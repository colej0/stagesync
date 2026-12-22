import { planFromSubscriptions, type SubscriptionLike } from "../lib/plans";
import { graphqlError, type AdminGraphql } from "../lib/throttle";
import type { PlanTier } from "../lib/types";
import prisma from "../db.server";
import { ensureShop } from "./shops.server";

const SHOP_QUERY = `#graphql
  query StageSyncShop {
    shop { name }
    currentAppInstallation {
      activeSubscriptions { id name status }
    }
  }
`;

export async function syncShopPlan(domain: string, admin: AdminGraphql): Promise<PlanTier> {
  await ensureShop(domain);
  const result = await admin.graphql(SHOP_QUERY);
  const error = graphqlError(result, "Plan sync");
  if (error) throw new Error(error);
  const data = result.data ?? {};
  const shop = data.shop as { name?: string } | undefined;
  const installation = data.currentAppInstallation as {
    activeSubscriptions?: Array<{ id?: string; name?: string; status?: string }>;
  } | undefined;
  const subscriptions: SubscriptionLike[] = (installation?.activeSubscriptions ?? []).map((subscription) => ({
    name: subscription.name,
    status: subscription.status,
  }));
  const plan = planFromSubscriptions(subscriptions);
  const winner = (installation?.activeSubscriptions ?? []).find((subscription) => {
    const mapped = planFromSubscriptions([{ name: subscription.name, status: subscription.status }]);
    return mapped === plan && plan !== "FREE";
  });
  await prisma.shop.update({
    where: { domain: domain.toLowerCase() },
    data: {
      name: shop?.name ?? undefined,
      plan,
      subscriptionId: winner?.id ?? null,
      subscriptionName: winner?.name ?? null,
      subscriptionStatus: plan === "FREE" ? null : (winner?.status ?? "ACTIVE"),
      uninstalledAt: null,
    },
  });
  return plan;
}
