import type { Prisma } from "@prisma/client";
import prisma from "../db.server";
import { featuresFor, effectivePlan } from "../lib/plans";
import { parseResourceConfig, parseScheduleHour, resolveFieldRules } from "../lib/config";
import type { AdminGraphql } from "../shopify/graphql.server";
import { executeSyncPlan } from "../lib/runner";
import { planRollback, snapshotFromRecords, type SafetySnapshotData } from "../lib/rollback";
import { selectDuePairs } from "../lib/schedule";
import { assertPublicWebhookUrl, postRunSummary, shouldSendSummary } from "../lib/summary";
import { idKey, DEFAULT_RESOURCE_CONFIG, type PlanTier, type ResourceConfig } from "../lib/types";
import { createPairingCode, redeemPairingCode } from "../lib/pairing";
import { unauthenticated } from "../shopify.server";
import { fetchCatalog, fetchLocationId } from "../shopify/fetch-catalog.server";
import { toAdminClient } from "../shopify/graphql.server";
import { applyRestore, createCatalogWriter } from "../shopify/write-catalog.server";
import { prismaPairingRepository } from "./pairing-repo.server";
import { claimNextQueuedRun, createRun, failStaleRuns, hasActiveSync, persistExecution } from "./runs.server";
import { normalizeShopDomain } from "./shops.server";

const pairInclude = {
  sourceShop: true,
  destinationShop: true,
} satisfies Prisma.StorePairInclude;

type PairWithShops = Prisma.StorePairGetPayload<{ include: typeof pairInclude }>;

export class UserFacingError extends Error {}

export async function loadPair(pairId: string, shopDomain: string): Promise<PairWithShops> {
  const domain = normalizeShopDomain(shopDomain);
  const pair = await prisma.storePair.findFirst({
    where: {
      id: pairId,
      OR: [{ sourceShop: { domain } }, { destinationShop: { domain } }],
    },
    include: pairInclude,
  });
  if (!pair) throw new Response("Store pair not found", { status: 404 });
  return pair;
}

export async function generateCodeForShop(shopId: string, pepper: string, now = new Date()) {
  return createPairingCode({ repo: prismaPairingRepository(), shopId, pepper, now });
}

export async function redeemCodeForShop(destinationShopId: string, code: string, pepper: string, now = new Date()) {
  return redeemPairingCode({ repo: prismaPairingRepository(), destinationShopId, code, pepper, now });
}

export async function disconnectPair(pairId: string, shopDomain: string) {
  const pair = await loadPair(pairId, shopDomain);
  await prisma.storePair.update({
    where: { id: pair.id },
    data: { status: "DISCONNECTED", disconnectedAt: new Date(), scheduleEnabled: false },
  });
}

export async function savePairConfig(pairId: string, shopDomain: string, config: ResourceConfig) {
  const pair = await loadPair(pairId, shopDomain);
  const plan = pairPlan(pair);
  const rules = resolveFieldRules(config, plan);
  if (rules.rejected) throw new UserFacingError(rules.rejected);
  await prisma.storePair.update({
    where: { id: pair.id },
    data: { resourceConfig: config as unknown as Prisma.InputJsonValue },
  });
}

export async function savePairSchedule(pairId: string, shopDomain: string, enabled: boolean, hour: unknown) {
  const pair = await loadPair(pairId, shopDomain);
  if (!featuresFor(pairPlan(pair)).schedule) {
    throw new UserFacingError("Daily sync is included with Pro and Agency.");
  }
  const scheduleHourUtc = parseScheduleHour(hour);
  if (scheduleHourUtc == null) throw new UserFacingError("Choose an hour from 0 to 23 UTC.");
  await prisma.storePair.update({
    where: { id: pair.id },
    data: {
      scheduleEnabled: enabled,
      scheduleHourUtc,
      scheduleEnabledAt: enabled ? (pair.scheduleEnabledAt ?? new Date()) : pair.scheduleEnabledAt,
    },
  });
}

export async function savePairWebhook(pairId: string, shopDomain: string, webhookUrl: string) {
  const pair = await loadPair(pairId, shopDomain);
  if (!featuresFor(pairPlan(pair)).summaries) {
    throw new UserFacingError("Run summaries are included with Agency.");
  }
  const trimmed = webhookUrl.trim();
  if (trimmed) await assertPublicWebhookUrl(trimmed);
  await prisma.storePair.update({
    where: { id: pair.id },
    data: { webhookUrl: trimmed || null },
  });
}

export async function runDryRun(pairId: string, shopDomain: string) {
  const pair = await requireConnected(pairId, shopDomain);
  const plan = pairPlan(pair);
  const run = await createRun({
    storePairId: pair.id,
    mode: "DRY_RUN",
    trigger: "MANUAL",
    plan,
    priority: false,
    triggeredByShop: normalizeShopDomain(shopDomain),
    status: "RUNNING",
  });
  try {
    const result = await executePair(pair, plan, "dry_run");
    await persistExecution(run.id, result, null);
    return { runId: run.id, result };
  } catch (error) {
    await markRunFailed(run.id, error, "Dry-run failed before it could finish.");
    throw error;
  }
}

async function markRunFailed(runId: string, error: unknown, fallback: string) {
  const message =
    error instanceof Response
      ? (fallback + " (" + error.status + " " + error.statusText + ")").trim()
      : error instanceof Error && error.message
        ? error.message
        : fallback;
  try {
    await prisma.syncRun.updateMany({
      where: { id: runId, status: { in: ["QUEUED", "RUNNING"] } },
      data: { status: "FAILED", error: message.slice(0, 1000), finishedAt: new Date() },
    });
  } catch (updateError) {
    console.error("[stagesync] could not mark run " + runId + " as failed", updateError);
  }
}

export async function startSync(pairId: string, shopDomain: string) {
  const pair = await requireConnected(pairId, shopDomain);
  if (await hasActiveSync(pair.id)) {
    throw new UserFacingError("A sync is already queued or running for this pair.");
  }
  const plan = pairPlan(pair);
  const run = await createRun({
    storePairId: pair.id,
    mode: "SYNC",
    trigger: "MANUAL",
    plan,
    priority: featuresFor(plan).priority,
    triggeredByShop: normalizeShopDomain(shopDomain),
  });
  await processQueue();
  return { runId: run.id };
}

export async function rollbackPair(pairId: string, shopDomain: string) {
  const pair = await requireConnected(pairId, shopDomain);
  const plan = pairPlan(pair);
  if (!featuresFor(plan).snapshots) {
    throw new UserFacingError("Rollback snapshots are included with Pro and Agency.");
  }
  const snapshot = await prisma.safetySnapshot.findFirst({
    where: { storePairId: pair.id, restoredAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!snapshot) throw new UserFacingError("There is no unrestored snapshot for this pair.");
  const destination = await adminFor(pair.destinationShop.domain);
  const currentRecords = await fetchCatalog(destination);
  const operations = planRollback(snapshot.payload as unknown as SafetySnapshotData, snapshotFromRecords(currentRecords, new Date().toISOString()));
  const ids = new Map<string, string>();
  for (const record of currentRecords) {
    if (record.shopifyId) ids.set(idKey(record.type, record.matchKey), record.shopifyId);
  }
  const results = await applyRestore(destination, operations, ids);
  const failed = results.filter((result) => result.error);
  await prisma.safetySnapshot.update({ where: { id: snapshot.id }, data: { restoredAt: new Date() } });
  const run = await createRun({
    storePairId: pair.id,
    mode: "ROLLBACK",
    trigger: "ROLLBACK",
    plan,
    priority: false,
    triggeredByShop: normalizeShopDomain(shopDomain),
    status: "RUNNING",
  });
  try {
    await finalizeRollbackRun(run.id, results, failed.length);
  } catch (error) {
    await markRunFailed(run.id, error, "Rollback failed before it could finish.");
    throw error;
  }
  return { runId: run.id, failed: failed.length };
}

async function finalizeRollbackRun(
  runId: string,
  results: Awaited<ReturnType<typeof applyRestore>>,
  failedCount: number,
) {
  const failed = { length: failedCount };
  await prisma.syncRun.update({
    where: { id: runId },
    data: {
      status: failed.length ? "FAILED" : "SUCCEEDED",
      finishedAt: new Date(),
      error: failed.length ? `${failed.length} rollback steps failed.` : null,
      summary: {
        created: results.filter((result) => result.action === "create" && !result.error).length,
        updated: results.filter((result) => result.action === "update" && !result.error).length,
        unchanged: 0,
        failed: failed.length,
        billable: results.length,
        cap: null,
        blocked: false,
        warning: null,
        message: failed.length ? "Some rollback steps failed." : "Rollback finished.",
      },
    },
  });
  if (results.length) {
    await prisma.syncRunItem.createMany({
      data: results.map((result, position) => ({
        syncRunId: runId,
        resourceType: "rollback",
        matchKey: result.matchKey,
        action: result.error ? "failed" : result.action,
        title: result.matchKey,
        error: result.error,
        position,
      })),
    });
  }
}

export async function runDueSyncs(now = new Date()) {
  await failStaleRuns(now);
  await prisma.pairingCode.deleteMany({ where: { expiresAt: { lt: now } } });
  const pairs = await prisma.storePair.findMany({
    where: { status: "CONNECTED", scheduleEnabled: true },
    include: pairInclude,
  });
  const due = selectDuePairs(
    pairs.map((pair) => ({
      id: pair.id,
      plan: pairPlan(pair),
      status: pair.status,
      scheduleEnabled: pair.scheduleEnabled,
      scheduleHourUtc: pair.scheduleHourUtc,
      scheduleEnabledAt: pair.scheduleEnabledAt,
      lastScheduledAt: pair.lastScheduledAt,
      sourceUninstalled: Boolean(pair.sourceShop.uninstalledAt),
      destinationUninstalled: Boolean(pair.destinationShop.uninstalledAt),
    })),
    now,
  );
  const enqueued: string[] = [];
  for (const candidate of due) {
    if (await hasActiveSync(candidate.id)) continue;
    const pair = pairs.find((entry) => entry.id === candidate.id);
    if (!pair) continue;
    const plan = pairPlan(pair);
    const run = await createRun({
      storePairId: pair.id,
      mode: "SYNC",
      trigger: "SCHEDULED",
      plan,
      priority: featuresFor(plan).priority,
    });
    await prisma.storePair.update({ where: { id: pair.id }, data: { lastScheduledAt: now } });
    enqueued.push(run.id);
  }
  const processed = await processQueue();
  return { enqueued, processed };
}

export async function processQueue(limit = 20): Promise<string[]> {
  const processed: string[] = [];
  for (let index = 0; index < limit; index += 1) {
    const runId = await claimNextQueuedRun();
    if (!runId) break;
    await executeQueuedRun(runId);
    processed.push(runId);
  }
  return processed;
}

async function executeQueuedRun(runId: string) {
  let run: Awaited<ReturnType<typeof loadQueuedRun>>;
  try {
    run = await loadQueuedRun(runId);
  } catch (error) {
    await markRunFailed(runId, error, "Sync failed before it could start.");
    return;
  }
  if (!run) return;
  try {
    const result = await executePair(run.storePair, run.planAtRun, "sync");
    await persistExecution(run.id, result, result.snapshot);
    if (result.status !== "blocked") {
      await prisma.storePair.update({ where: { id: run.storePairId }, data: { lastSyncAt: new Date() } });
    }
    await deliverSummary(run.storePair, run.id, run.planAtRun, result.summary, "sync");
  } catch (error) {
    console.error(`[stagesync] run ${runId} failed`);
    await markRunFailed(runId, error, "Sync failed before it could write.");
  }
}

function loadQueuedRun(runId: string) {
  return prisma.syncRun.findUnique({ where: { id: runId }, include: { storePair: { include: pairInclude } } });
}

async function executePair(pair: PairWithShops, plan: PlanTier, mode: "dry_run" | "sync") {
  const source = await adminFor(pair.sourceShop.domain);
  const destination = await adminFor(pair.destinationShop.domain);
  const [sourceRecords, destinationRecords] = await Promise.all([fetchCatalog(source), fetchCatalog(destination)]);
  const config = parseResourceConfig(pair.resourceConfig) ?? DEFAULT_RESOURCE_CONFIG;
  return executeSyncPlan({
    mode,
    plan,
    config,
    source: sourceRecords,
    destination: destinationRecords,
    // The location is looked up lazily on the first product write, so the Free-tier cap
    // and other blocks are evaluated first and an over-cap run never touches locations.
    writer:
      mode === "sync"
        ? createCatalogWriter(destination, {
            resolveLocationId: () => lookupInventoryLocation(destination, config, plan),
          })
        : undefined,
    snapshot: async () => snapshotFromRecords(destinationRecords, new Date().toISOString()),
  });
}

async function deliverSummary(
  pair: PairWithShops,
  runId: string,
  plan: PlanTier,
  summary: { created: number; updated: number; unchanged: number; failed: number },
  mode: "sync" | "rollback",
) {
  if (!shouldSendSummary(plan, pair.webhookUrl, mode) || !pair.webhookUrl) return;
  try {
    await assertPublicWebhookUrl(pair.webhookUrl);
    await postRunSummary(pair.webhookUrl, {
      app: "stagesync",
      pairId: pair.id,
      runId,
      mode,
      source: pair.sourceShop.domain,
      destination: pair.destinationShop.domain,
      counts: summary,
      finishedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error(`[stagesync] summary webhook failed for pair ${pair.id}`);
  }
}

/**
 * Finds the destination location used for inventory quantities. StageSync does not request
 * read_locations, so Shopify may deny this query; in that case (or on any other lookup
 * failure) return null so products still sync without inventoryQuantities.
 */
async function lookupInventoryLocation(
  destination: AdminGraphql,
  config: ResourceConfig,
  plan: PlanTier,
): Promise<string | null> {
  if (!config.products) return null;
  if (resolveFieldRules(config, plan).rules.skipInventory) return null;
  try {
    return await fetchLocationId(destination);
  } catch (error) {
    console.warn(
      "[stagesync] destination location lookup unavailable; syncing products without inventory quantities:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

async function adminFor(domain: string) {
  try {
    const context = await unauthenticated.admin(domain);
    return toAdminClient(context.admin);
  } catch (error) {
    console.error(`[stagesync] offline session missing for ${domain}`);
    throw new UserFacingError(`${domain} needs to open StageSync again before it can sync.`);
  }
}

async function requireConnected(pairId: string, shopDomain: string) {
  const pair = await loadPair(pairId, shopDomain);
  if (pair.status !== "CONNECTED") throw new UserFacingError("This store pair is disconnected.");
  if (pair.sourceShop.uninstalledAt || pair.destinationShop.uninstalledAt) {
    throw new UserFacingError("One of the stores has uninstalled StageSync.");
  }
  return pair;
}

function pairPlan(pair: PairWithShops): PlanTier {
  return effectivePlan(pair.sourceShop.plan, pair.destinationShop.plan);
}
