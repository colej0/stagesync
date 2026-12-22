import { enforceItemCap } from "./cap";
import { enabledResourceTypes, resolveFieldRules } from "./config";
import { diffRecords } from "./diff";
import { orderDiffEntries } from "./order";
import { featuresFor } from "./plans";
import type { SafetySnapshotData } from "./rollback";
import {
  idKey,
  type DiffEntry,
  type FieldRules,
  type FingerprintedRecord,
  type PlanTier,
  type ResourceConfig,
  type RunSummary,
  type SyncRecord,
} from "./types";

export interface UpsertRequest {
  record: FingerprintedRecord;
  destination: FingerprintedRecord | null;
  action: "create" | "update";
  rules: FieldRules;
  ids: Map<string, string>;
}

export interface CatalogWriter {
  upsert(request: UpsertRequest): Promise<{ id: string; warning?: string }>;
}

export interface ItemResult {
  type: DiffEntry["type"];
  title: string;
  action: DiffEntry["action"];
  matchedBy: DiffEntry["matchedBy"];
  sourceMatchKey: string;
  destMatchKey: string | null;
  status: "create" | "update" | "unchanged" | "failed";
  destId: string | null;
  error: string | null;
  warning: string | null;
}

export interface ExecutionResult {
  status: "succeeded" | "failed" | "blocked";
  blockedReason: "cap" | "exclusions" | null;
  message: string | null;
  warning: string | null;
  summary: RunSummary;
  items: ItemResult[];
  snapshot: SafetySnapshotData | null;
}

export async function executeSyncPlan(input: {
  mode: "dry_run" | "sync";
  plan: PlanTier;
  config: ResourceConfig;
  source: SyncRecord[];
  destination: SyncRecord[];
  writer?: CatalogWriter;
  snapshot?: () => Promise<SafetySnapshotData>;
}): Promise<ExecutionResult> {
  const features = featuresFor(input.plan);
  const resolved = resolveFieldRules(input.config, input.plan);
  if (input.mode === "sync" && resolved.rejected) {
    return blocked("exclusions", resolved.rejected, input.plan);
  }

  const rules = resolved.rejected ? { skipPrice: false, skipInventory: false } : resolved.rules;
  const allowed = new Set(enabledResourceTypes(input.config));
  const source = input.source.filter((record) => allowed.has(record.type));
  const destination = input.destination.filter((record) => allowed.has(record.type));
  const entries = orderDiffEntries(diffRecords(source, destination, rules));
  const cap = enforceItemCap(input.plan, entries, input.mode);

  if (input.mode === "dry_run") {
    const warning = [cap.ok ? cap.warning : null, resolved.rejected].filter(Boolean).join(" ") || null;
    const items = entries.map((entry) => previewItem(entry));
    return {
      status: "succeeded",
      blockedReason: null,
      message: null,
      warning,
      summary: summarize(items, input.plan, false, warning, null, cap.ok ? cap.billable : entries.length),
      items,
      snapshot: null,
    };
  }

  if (!cap.ok) return blocked("cap", cap.message, input.plan, cap.billable);

  const structural = entries.some(
    (entry) =>
      (entry.action === "create" || entry.action === "update") &&
      (entry.type === "collection" || entry.type === "menu" || entry.type === "redirect"),
  );
  let snapshot: SafetySnapshotData | null = null;
  if (features.snapshots && structural) {
    if (!input.snapshot) {
      return failedResult("A safety snapshot is required before this sync.", input.plan, cap.billable);
    }
    try {
      snapshot = await input.snapshot();
    } catch (error) {
      return failedResult(
        error instanceof Error ? error.message : "Could not capture a safety snapshot. Nothing was changed.",
        input.plan,
        cap.billable,
      );
    }
  }

  if (!input.writer) return failedResult("Sync writer is not configured.", input.plan, cap.billable);

  const sourceByKey = new Map(source.map((record) => [`${record.type}:${record.matchKey}`, record]));
  const destinationByKey = new Map(destination.map((record) => [`${record.type}:${record.matchKey}`, record]));
  const ids = new Map<string, string>();
  for (const record of destination) {
    if (record.shopifyId) ids.set(idKey(record.type, record.matchKey), record.shopifyId);
  }

  const items: ItemResult[] = [];
  let mutations = 0;
  for (const entry of entries) {
    if (entry.action === "unchanged") {
      items.push(previewItem(entry));
      continue;
    }
    if (features.maxItemsPerSync != null && mutations >= features.maxItemsPerSync) {
      items.push({
        ...previewItem(entry),
        status: "failed",
        error: `Free plan item cap of ${features.maxItemsPerSync} was reached. Remaining items were not written.`,
      });
      continue;
    }
    const record = sourceByKey.get(`${entry.type}:${entry.sourceMatchKey}`);
    if (!record) {
      items.push({ ...previewItem(entry), status: "failed", error: "Source record was missing." });
      continue;
    }
    const destinationRecord = entry.destMatchKey
      ? destinationByKey.get(`${entry.type}:${entry.destMatchKey}`) ?? null
      : null;
    try {
      const written = await input.writer.upsert({
        record: { ...record, fingerprint: "" },
        destination: destinationRecord ? { ...destinationRecord, fingerprint: "" } : null,
        action: entry.action,
        rules,
        ids,
      });
      ids.set(idKey(record.type, record.matchKey), written.id);
      if (destinationRecord) ids.set(idKey(destinationRecord.type, destinationRecord.matchKey), written.id);
      mutations += 1;
      items.push({
        ...previewItem(entry),
        status: entry.action,
        destId: written.id,
        warning: written.warning ?? null,
      });
    } catch (error) {
      items.push({
        ...previewItem(entry),
        status: "failed",
        error: error instanceof Error ? error.message : "Sync item failed.",
      });
    }
  }

  const failed = items.some((item) => item.status === "failed");
  const warning = null;
  return {
    status: failed ? "failed" : "succeeded",
    blockedReason: null,
    message: failed ? "Some items failed. Successful items were saved and can be retried idempotently." : null,
    warning,
    summary: summarize(items, input.plan, false, warning, failed ? "Some items failed." : null, cap.billable),
    items,
    snapshot,
  };
}

export function itemsToPersist(items: ItemResult[], unchangedSample = 50): ItemResult[] {
  return [...items.filter((item) => item.status !== "unchanged"), ...items.filter((item) => item.status === "unchanged").slice(0, unchangedSample)];
}

function previewItem(entry: DiffEntry): ItemResult {
  return {
    type: entry.type,
    title: entry.title,
    action: entry.action,
    matchedBy: entry.matchedBy,
    sourceMatchKey: entry.sourceMatchKey,
    destMatchKey: entry.destMatchKey,
    status: entry.action,
    destId: null,
    error: null,
    warning: null,
  };
}

function blocked(reason: "cap" | "exclusions", message: string, plan: PlanTier, billable = 0): ExecutionResult {
  return {
    status: "blocked",
    blockedReason: reason,
    message,
    warning: null,
    summary: summarize([], plan, true, null, message, billable),
    items: [],
    snapshot: null,
  };
}

function failedResult(message: string, plan: PlanTier, billable: number): ExecutionResult {
  return {
    status: "failed",
    blockedReason: null,
    message,
    warning: null,
    summary: summarize([], plan, false, null, message, billable),
    items: [],
    snapshot: null,
  };
}

function summarize(
  items: ItemResult[],
  plan: PlanTier,
  blockedRun: boolean,
  warning: string | null,
  message: string | null,
  billable: number,
): RunSummary {
  return {
    created: items.filter((item) => item.status === "create").length,
    updated: items.filter((item) => item.status === "update").length,
    unchanged: items.filter((item) => item.status === "unchanged").length,
    failed: items.filter((item) => item.status === "failed").length,
    billable,
    cap: featuresFor(plan).maxItemsPerSync,
    blocked: blockedRun,
    warning,
    message,
  };
}
