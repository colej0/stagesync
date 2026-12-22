import { Prisma, type RunTrigger, type SyncMode } from "@prisma/client";
import prisma from "../db.server";
import { itemsToPersist, type ExecutionResult } from "../lib/runner";
import type { PlanTier } from "../lib/types";
import type { SafetySnapshotData } from "../lib/rollback";

export function asJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export async function failStaleRuns(now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - 30 * 60 * 1000);
  await prisma.syncRun.updateMany({
    where: { status: "RUNNING", startedAt: { lt: cutoff } },
    data: { status: "FAILED", error: "Run timed out before it finished.", finishedAt: now },
  });
}

export async function hasActiveSync(pairId: string): Promise<boolean> {
  const active = await prisma.syncRun.findFirst({
    where: { storePairId: pairId, mode: "SYNC", status: { in: ["QUEUED", "RUNNING"] } },
    select: { id: true },
  });
  return Boolean(active);
}

export async function createRun(input: {
  storePairId: string;
  mode: SyncMode;
  trigger: RunTrigger;
  plan: PlanTier;
  priority: boolean;
  triggeredByShop?: string | null;
  status?: "QUEUED" | "RUNNING";
}) {
  return prisma.syncRun.create({
    data: {
      storePairId: input.storePairId,
      mode: input.mode,
      status: input.status ?? "QUEUED",
      trigger: input.trigger,
      planAtRun: input.plan,
      priority: input.priority,
      triggeredByShop: input.triggeredByShop ?? null,
      startedAt: input.status === "RUNNING" ? new Date() : null,
    },
  });
}

export async function claimNextQueuedRun(): Promise<string | null> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH next AS (
      SELECT id FROM "SyncRun"
      WHERE status = 'QUEUED'::"RunStatus"
      ORDER BY priority DESC, "createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE "SyncRun" AS run
    SET status = 'RUNNING'::"RunStatus", "startedAt" = NOW()
    FROM next
    WHERE run.id = next.id
    RETURNING run.id
  `;
  return rows[0]?.id ?? null;
}

export async function persistExecution(runId: string, result: ExecutionResult, snapshot: SafetySnapshotData | null): Promise<void> {
  const items = itemsToPersist(result.items);
  await prisma.$transaction(async (tx) => {
    if (items.length) {
      await tx.syncRunItem.createMany({
        data: items.map((item, position) => ({
          syncRunId: runId,
          resourceType: item.type,
          matchKey: item.sourceMatchKey,
          action: item.status,
          title: item.title,
          error: item.error,
          warning: item.warning,
          destId: item.destId,
          position,
        })),
      });
    }
    await tx.syncRun.update({
      where: { id: runId },
      data: {
        status: result.status === "succeeded" ? "SUCCEEDED" : result.status === "blocked" ? "BLOCKED" : "FAILED",
        summary: asJson(result.summary),
        error: result.message,
        finishedAt: new Date(),
      },
    });
    if (snapshot) {
      const run = await tx.syncRun.findUnique({ where: { id: runId }, select: { storePairId: true } });
      if (run) {
        await tx.safetySnapshot.create({
          data: { storePairId: run.storePairId, syncRunId: runId, payload: asJson(snapshot) },
        });
      }
    }
  });
}
