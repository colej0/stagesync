import { assertNever, type PlanTier } from "./types";

/** Free sync cap. Twice Duplify's 5-item free limit, and strictly enforced. */
export const FREE_ITEM_CAP = 10;

export interface PlanFeatures {
  maxPairs: number;
  maxItemsPerSync: number | null;
  exclusions: boolean;
  snapshots: boolean;
  schedule: boolean;
  summaries: boolean;
  priority: boolean;
}

export function featuresFor(plan: PlanTier): PlanFeatures {
  switch (plan) {
    case "FREE":
      return {
        maxPairs: 1,
        maxItemsPerSync: FREE_ITEM_CAP,
        exclusions: false,
        snapshots: false,
        schedule: false,
        summaries: false,
        priority: false,
      };
    case "PRO":
      return {
        maxPairs: 1,
        maxItemsPerSync: null,
        exclusions: true,
        snapshots: true,
        schedule: true,
        summaries: false,
        priority: false,
      };
    case "AGENCY":
      return {
        maxPairs: 5,
        maxItemsPerSync: null,
        exclusions: true,
        snapshots: true,
        schedule: true,
        summaries: true,
        priority: true,
      };
    default:
      return assertNever(plan);
  }
}

export function planRank(plan: PlanTier): number {
  switch (plan) {
    case "FREE":
      return 0;
    case "PRO":
      return 1;
    case "AGENCY":
      return 2;
    default:
      return assertNever(plan);
  }
}

/** The pair uses the higher plan of the two installed shops. */
export function effectivePlan(left: PlanTier, right: PlanTier): PlanTier {
  return planRank(left) >= planRank(right) ? left : right;
}

export function shopSlug(shopDomain: string): string {
  return shopDomain.trim().toLowerCase().replace(/\.myshopify\.com$/, "");
}

export function managedPricingUrl(shopDomain: string, appHandle: string): string | null {
  const handle = appHandle.trim();
  if (!handle) return null;
  return `https://admin.shopify.com/store/${shopSlug(shopDomain)}/charges/${handle}/pricing_plans`;
}

export interface SubscriptionLike {
  name?: string | null;
  status?: string | null;
  planHandle?: string | null;
}

export function planFromSubscription(subscription: SubscriptionLike): PlanTier {
  const status = (subscription.status || "ACTIVE").toUpperCase();
  if (status !== "ACTIVE") return "FREE";
  return planFromLabel(subscription.planHandle, subscription.name);
}

export function planFromSubscriptions(subscriptions: SubscriptionLike[]): PlanTier {
  let best: PlanTier = "FREE";
  for (const subscription of subscriptions) {
    const plan = planFromSubscription(subscription);
    if (planRank(plan) > planRank(best)) best = plan;
  }
  return best;
}

export function planFromLabel(planHandle?: string | null, name?: string | null): PlanTier {
  const handle = (planHandle || "").trim().toLowerCase();
  const label = (name || "").trim().toLowerCase();
  if (handle === "agency" || label === "agency" || label.startsWith("agency")) return "AGENCY";
  if (handle === "pro" || label === "pro" || label.startsWith("pro")) return "PRO";
  return "FREE";
}

export function isPlanTier(value: string): value is PlanTier {
  return value === "FREE" || value === "PRO" || value === "AGENCY";
}

export const PLAN_CATALOG = [
  {
    id: "FREE" as const,
    name: "Free",
    price: "$0/mo",
    detail: "1 store pair, 10 items per sync, unlimited dry-run previews, and manual runs.",
  },
  {
    id: "PRO" as const,
    name: "Pro",
    price: "$29/mo or $290/yr",
    detail: "1 store pair, unlimited items, skip price, skip inventory, rollback snapshots, and a daily sync. 7-day trial.",
  },
  {
    id: "AGENCY" as const,
    name: "Agency",
    price: "$59/mo or $590/yr",
    detail: "5 store pairs, unlimited items, priority queue, daily sync, and Slack or webhook run summaries. 7-day trial.",
  },
];
