import type { LoaderFunctionArgs } from "@remix-run/node";
import { Link, useLoaderData } from "@remix-run/react";
import { connectionHealth } from "../lib/health";
import { featuresFor, effectivePlan, managedPricingUrl, PLAN_CATALOG } from "../lib/plans";
import prisma from "../db.server";
import { requireAdmin } from "../services/request.server";
import { offlineSessionShops } from "../services/shops.server";
import { UpgradeLink } from "../components/embedded";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, shop } = await requireAdmin(request);
  const pairs = await prisma.storePair.findMany({
    where: { OR: [{ sourceShopId: shop.id }, { destinationShopId: shop.id }] },
    include: { sourceShop: true, destinationShop: true },
    orderBy: { updatedAt: "desc" },
  });
  const domains = [...new Set(pairs.flatMap((pair) => [pair.sourceShop.domain, pair.destinationShop.domain]))];
  const sessions = await offlineSessionShops(domains);
  const features = featuresFor(shop.plan);
  return {
    shop: session.shop,
    plan: shop.plan,
    itemCap: features.maxItemsPerSync,
    pairLimit: features.maxPairs,
    pricingUrl: managedPricingUrl(session.shop, process.env.SHOPIFY_APP_HANDLE || ""),
    plans: PLAN_CATALOG,
    pairs: pairs.map((pair) => {
      const plan = effectivePlan(pair.sourceShop.plan, pair.destinationShop.plan);
      const health = connectionHealth({
        status: pair.status,
        sourceUninstalled: Boolean(pair.sourceShop.uninstalledAt),
        destinationUninstalled: Boolean(pair.destinationShop.uninstalledAt),
        sourceSession: sessions.has(pair.sourceShop.domain),
        destinationSession: sessions.has(pair.destinationShop.domain),
      });
      return {
        id: pair.id,
        status: pair.status,
        source: pair.sourceShop.domain,
        destination: pair.destinationShop.domain,
        plan,
        health: health.state,
        detail: health.detail,
        lastSyncAt: pair.lastSyncAt?.toISOString() ?? null,
      };
    }),
  };
};

export default function Dashboard() {
  const data = useLoaderData<typeof loader>();
  const cap = data.itemCap == null ? "unlimited items" : `${data.itemCap} items per sync`;

  return (
    <s-page heading="StageSync">
      <s-section heading="This store">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            {data.shop} is on {data.plan}. This plan allows {data.pairLimit} store {data.pairLimit === 1 ? "pair" : "pairs"} and {cap}. Dry-run previews are unlimited.
          </s-paragraph>
          <UpgradeLink href={data.pricingUrl} />
        </s-stack>
      </s-section>
      <s-section heading="Store pairs">
        {data.pairs.length === 0 ? (
          <s-paragraph>
            No store pairs yet. Generate a pairing code on the source store, then enter it on the destination.
          </s-paragraph>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Source</s-table-header>
              <s-table-header>Destination</s-table-header>
              <s-table-header>Plan</s-table-header>
              <s-table-header>Health</s-table-header>
              <s-table-header>Last sync</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {data.pairs.map((pair) => (
                <s-table-row key={pair.id}>
                  <s-table-cell>
                    <Link to={`/app/pairs/${pair.id}`} style={{ color: "#005bd3", textDecoration: "underline" }}>{pair.source}</Link>
                  </s-table-cell>
                  <s-table-cell>{pair.destination}</s-table-cell>
                  <s-table-cell>{pair.plan}</s-table-cell>
                  <s-table-cell>{pair.health}</s-table-cell>
                  <s-table-cell>{pair.lastSyncAt ? pair.lastSyncAt.slice(0, 16).replace("T", " ") : "Never"}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
        <Link to="/app/pairs" style={{ color: "#005bd3", textDecoration: "underline" }}>Manage pairs</Link>
      </s-section>
    </s-page>
  );
}
