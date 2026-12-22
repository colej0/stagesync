import { planFromSubscription, type SubscriptionLike } from "./plans";
import type { PlanTier } from "./types";

export interface SubscriptionUpdate {
  plan: PlanTier;
  status: string;
  subscriptionId: string | null;
  name: string | null;
}

export interface WebhookStore {
  markUninstalled(shop: string, at: Date): Promise<void>;
  redactShop(shop: string): Promise<void>;
  updateScopes(shop: string, scopes: string[]): Promise<void>;
  updateSubscription(shop: string, subscription: SubscriptionUpdate): Promise<void>;
}

export function subscriptionFromWebhook(payload: unknown): SubscriptionUpdate {
  const root = asRecord(payload);
  const subscription = asRecord(root.app_subscription ?? root);
  const name = stringOrNull(subscription.name);
  const status = (stringOrNull(subscription.status) || "CANCELLED").toUpperCase();
  const planHandle = stringOrNull(subscription.plan_handle);
  const parsed: SubscriptionLike = { name, status, planHandle };
  return {
    plan: planFromSubscription(parsed),
    status,
    subscriptionId: stringOrNull(subscription.admin_graphql_api_id),
    name,
  };
}

export async function dispatchWebhook(input: {
  topic: string;
  shop: string;
  payload: unknown;
  store: WebhookStore;
  now: Date;
}): Promise<{ action: string }> {
  const topic = input.topic.toLowerCase();
  if (!input.shop) return { action: "ignored" };
  if (topic === "customers/data_request" || topic === "customers/redact") {
    return { action: "no_customer_data" };
  }
  if (topic === "shop/redact") {
    await input.store.redactShop(input.shop);
    return { action: "redact_shop" };
  }
  if (topic === "app/uninstalled") {
    await input.store.markUninstalled(input.shop, input.now);
    return { action: "uninstalled" };
  }
  if (topic === "app/scopes_update") {
    const root = asRecord(input.payload);
    const current = Array.isArray(root.current) ? root.current.filter((scope): scope is string => typeof scope === "string") : [];
    await input.store.updateScopes(input.shop, current);
    return { action: "scopes_update" };
  }
  if (topic === "app_subscriptions/update") {
    await input.store.updateSubscription(input.shop, subscriptionFromWebhook(input.payload));
    return { action: "subscription_update" };
  }
  return { action: "ignored" };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}
