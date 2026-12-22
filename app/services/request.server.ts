import { PairingError } from "../lib/pairing";
import { authenticate } from "../shopify.server";
import { toAdminClient } from "../shopify/graphql.server";
import { syncShopPlan } from "./billing.server";
import { UserFacingError } from "./orchestrator.server";
import { ensureShop } from "./shops.server";

export async function requireAdmin(request: Request) {
  const { session, admin } = await authenticate.admin(request);
  const shop = await ensureShop(session.shop);
  let plan = shop.plan;
  try {
    plan = await syncShopPlan(session.shop, toAdminClient(admin));
  } catch (error) {
    console.error(`[stagesync] plan sync failed for ${session.shop}: ${error instanceof Error ? error.message : "unknown"}`);
  }
  const refreshed = plan === shop.plan ? shop : await ensureShop(session.shop);
  return { session, admin, shop: { ...refreshed, plan } };
}

export function apiSecret(): string {
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret) throw new UserFacingError("SHOPIFY_API_SECRET is not configured.");
  return secret;
}

export function actionFailure(error: unknown): { error: string } {
  if (error instanceof Response) throw error;
  if (error instanceof UserFacingError || error instanceof PairingError) return { error: error.message };
  const message = error instanceof Error ? error.message : "";
  console.error(`[stagesync] action failed: ${message || "unknown"}`);
  if (message && message.length < 400) return { error: message };
  return { error: "Something went wrong. Try again, or check the run history." };
}
