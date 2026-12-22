import type { PlanTier } from "./types";

export function latestSlot(now: Date, scheduleHourUtc: number): Date {
  const hour = Math.min(23, Math.max(0, Math.trunc(scheduleHourUtc)));
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, 0, 0, 0);
  if (now.getTime() >= today) return new Date(today);
  return new Date(today - 24 * 60 * 60 * 1000);
}

export function isDailySyncDue(input: {
  now: Date;
  scheduleHourUtc: number;
  enabledAt: Date;
  lastScheduledAt: Date | null;
}): boolean {
  const slot = latestSlot(input.now, input.scheduleHourUtc);
  if (slot.getTime() < input.enabledAt.getTime()) return false;
  if (input.now.getTime() < slot.getTime()) return false;
  if (!input.lastScheduledAt) return true;
  return input.lastScheduledAt.getTime() < slot.getTime();
}

export interface DuePair {
  id: string;
  plan: PlanTier;
  status: "CONNECTED" | "DISCONNECTED";
  scheduleEnabled: boolean;
  scheduleHourUtc: number;
  scheduleEnabledAt: Date | null;
  lastScheduledAt: Date | null;
  sourceUninstalled: boolean;
  destinationUninstalled: boolean;
}

export function selectDuePairs(pairs: DuePair[], now: Date): DuePair[] {
  return pairs
    .filter((pair) => pair.status === "CONNECTED" && pair.scheduleEnabled)
    .filter((pair) => pair.plan === "PRO" || pair.plan === "AGENCY")
    .filter((pair) => !pair.sourceUninstalled && !pair.destinationUninstalled)
    .filter(
      (pair) =>
        pair.scheduleEnabledAt != null &&
        isDailySyncDue({
          now,
          scheduleHourUtc: pair.scheduleHourUtc,
          enabledAt: pair.scheduleEnabledAt,
          lastScheduledAt: pair.lastScheduledAt,
        }),
    )
    .sort((left, right) => {
      const priority = Number(right.plan === "AGENCY") - Number(left.plan === "AGENCY");
      if (priority !== 0) return priority;
      return left.id.localeCompare(right.id);
    });
}

export function isStaleRun(startedAt: Date | null, now: Date, staleMs = 30 * 60 * 1000): boolean {
  if (!startedAt) return false;
  return now.getTime() - startedAt.getTime() > staleMs;
}

export interface QueueCandidate {
  id: string;
  priority: boolean;
  createdAt: Date;
  status: string;
}

export function sortQueuedRuns(runs: QueueCandidate[]): QueueCandidate[] {
  return runs
    .filter((run) => run.status === "QUEUED")
    .sort((left, right) => Number(right.priority) - Number(left.priority) || left.createdAt.getTime() - right.createdAt.getTime());
}
