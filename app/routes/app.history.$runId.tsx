import type { LoaderFunctionArgs } from "@remix-run/node";
import { Link, useLoaderData } from "@remix-run/react";
import prisma from "../db.server";
import { statusLabel } from "../components/embedded";
import { requireAdmin } from "../services/request.server";
import { normalizeShopDomain } from "../services/shops.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await requireAdmin(request);
  const domain = normalizeShopDomain(session.shop);
  const run = await prisma.syncRun.findFirst({
    where: {
      id: params.runId || "",
      storePair: { OR: [{ sourceShop: { domain } }, { destinationShop: { domain } }] },
    },
    include: {
      storePair: { include: { sourceShop: true, destinationShop: true } },
      items: { orderBy: { position: "asc" }, take: 201 },
    },
  });
  if (!run) throw new Response("Run not found", { status: 404 });
  const summary = readSummary(run.summary);
  return {
    id: run.id,
    mode: run.mode,
    status: run.status,
    trigger: run.trigger,
    error: run.error,
    source: run.storePair.sourceShop.domain,
    destination: run.storePair.destinationShop.domain,
    pairId: run.storePairId,
    summary,
    truncated: run.items.length > 200,
    items: run.items.slice(0, 200).map((item) => ({
      id: item.id,
      type: item.resourceType,
      title: item.title || item.matchKey,
      action: item.action,
      error: item.error,
      warning: item.warning,
    })),
  };
};

export default function RunDetail() {
  const run = useLoaderData<typeof loader>();
  return (
    <s-page heading={`${run.mode} ${run.status}`}>
      <s-section heading="Run">
        <s-paragraph>
          {run.source} → {run.destination}. Trigger {run.trigger}.
        </s-paragraph>
        {run.error ? <s-paragraph>{run.error}</s-paragraph> : null}
        {run.summary ? (
          <s-paragraph>
            {run.summary.created} create, {run.summary.updated} update, {run.summary.unchanged} unchanged, {run.summary.failed} failed.
            {run.summary.warning ? ` ${run.summary.warning}` : ""}
          </s-paragraph>
        ) : null}
        <Link to={`/app/pairs/${run.pairId}`} style={{ color: "#005bd3", textDecoration: "underline" }}>Back to the pair</Link>
      </s-section>
      <s-section heading="Items">
        {run.items.length === 0 ? (
          <s-paragraph>No item rows were stored for this run.</s-paragraph>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Item</s-table-header>
              <s-table-header>Type</s-table-header>
              <s-table-header>Result</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {run.items.map((item) => (
                <s-table-row key={item.id}>
                  <s-table-cell>{item.title}</s-table-cell>
                  <s-table-cell>{item.type}</s-table-cell>
                  <s-table-cell>
                    {statusLabel(item.action)}
                    {item.error ? ` — ${item.error}` : ""}
                    {item.warning ? ` (${item.warning})` : ""}
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
        {run.truncated ? <s-paragraph>Showing the first 200 item rows.</s-paragraph> : null}
      </s-section>
    </s-page>
  );
}

function readSummary(value: unknown): {
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
  warning: string | null;
} | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const numberOrZero = (input: unknown) => (typeof input === "number" ? input : 0);
  return {
    created: numberOrZero(record.created),
    updated: numberOrZero(record.updated),
    unchanged: numberOrZero(record.unchanged),
    failed: numberOrZero(record.failed),
    warning: typeof record.warning === "string" ? record.warning : null,
  };
}
