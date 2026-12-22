import { featuresFor } from "./plans";
import type { DiffEntry, PlanTier } from "./types";

export function billableEntries(entries: DiffEntry[]): DiffEntry[] {
  return entries.filter((entry) => entry.action === "create" || entry.action === "update");
}

export function enforceItemCap(
  plan: PlanTier,
  entries: DiffEntry[],
  mode: "dry_run" | "sync",
): { ok: true; billable: number; cap: number | null; warning: string | null } | { ok: false; billable: number; cap: number; message: string } {
  const billable = billableEntries(entries).length;
  const cap = featuresFor(plan).maxItemsPerSync;
  if (mode === "dry_run") {
    const warning =
      cap != null && billable > cap
        ? `Free plan syncs up to ${cap} items per run. This preview has ${billable} creates or updates. Dry-run previews stay unlimited.`
        : null;
    return { ok: true, billable, cap, warning };
  }
  if (cap != null && billable > cap) {
    return {
      ok: false,
      billable,
      cap,
      message: `Free plan syncs up to ${cap} items per run (creates and updates). This run has ${billable}. Dry-run previews stay unlimited. Upgrade to Pro for unlimited items.`,
    };
  }
  return { ok: true, billable, cap, warning: null };
}
