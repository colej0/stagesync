import type { LoaderFunctionArgs } from "@remix-run/node";
import { Link, useLoaderData } from "@remix-run/react";
import prisma from "../db.server";
import { requireAdmin } from "../services/request.server";
import { normalizeShopDomain } from "../services/shops.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await requireAdmin(request);
  const domain = normalizeShopDomain(session.shop);
  const runs = await prisma.syncRun.findMany({
    where: { storePair: { OR: [{ sourceShop: { domain } }, { destinationShop: { domain } }] } },
    include: { storePair: { include: { sourceShop: true, destinationShop: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return {
    runs: runs.map((run) => ({
      id: run.id,
      mode: run.mode,
      status: run.status,
      trigger: run.trigger,
      source: run.storePair.sourceShop.domain,
      destination: run.storePair.destinationShop.domain,
      createdAt: run.createdAt.toISOString(),
      error: run.error,
    })),
  };
};

export default function History() {
  const data = useLoaderData<typeof loader>();
  return (
    <s-page heading="Sync history">
      <s-section>
        {data.runs.length === 0 ? (
          <s-paragraph>No runs yet. A dry-run or sync from a store pair will show up here.</s-paragraph>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">When</s-table-header>
              <s-table-header>Pair</s-table-header>
              <s-table-header>Mode</s-table-header>
              <s-table-header>Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {data.runs.map((run) => (
                <s-table-row key={run.id}>
                  <s-table-cell>
                    <Link to={`/app/history/${run.id}`} style={{ color: "#005bd3", textDecoration: "underline" }}>{run.createdAt.replace("T", " ").slice(0, 16)} UTC</Link>
                  </s-table-cell>
                  <s-table-cell>
                    {run.source} → {run.destination}
                  </s-table-cell>
                  <s-table-cell>
                    {run.mode} / {run.trigger}
                  </s-table-cell>
                  <s-table-cell>{run.error ? `${run.status}: ${run.error}` : run.status}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>
    </s-page>
  );
}
