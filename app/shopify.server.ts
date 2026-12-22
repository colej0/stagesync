import "@shopify/shopify-app-remix/adapters/node";
import { ApiVersion, AppDistribution, shopifyApp } from "@shopify/shopify-app-remix/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import prisma from "./db.server";
import { syncShopPlan } from "./services/billing.server";
import { ensureShop } from "./services/shops.server";
import { toAdminClient } from "./shopify/graphql.server";

const appUrl = process.env.SHOPIFY_APP_URL || "http://localhost:3000";
const apiKey = process.env.SHOPIFY_API_KEY || "stagesync-build-placeholder";
const apiSecretKey = process.env.SHOPIFY_API_SECRET || "stagesync-build-placeholder";
const scopes = (
  process.env.SCOPES ||
  "write_products,write_online_store_navigation,write_content,write_metaobject_definitions,write_metaobjects"
)
  .split(",")
  .map((scope) => scope.trim())
  .filter(Boolean);

const missing = ["SHOPIFY_API_KEY", "SHOPIFY_API_SECRET", "SHOPIFY_APP_URL"].filter((key) => !process.env[key]);
if (missing.length) {
  console.warn(`StageSync is missing ${missing.join(", ")}. Shopify authentication will fail until they are set.`);
}

const shopify = shopifyApp({
  apiKey,
  apiSecretKey,
  apiVersion: ApiVersion.October26,
  scopes,
  appUrl,
  authPathPrefix: "/auth",
  sessionStorage: new PrismaSessionStorage(prisma),
  distribution: AppDistribution.AppStore,
  isEmbeddedApp: true,
  future: {
    unstable_newEmbeddedAuthStrategy: true,
    expiringOfflineAccessTokens: true,
  },
  hooks: {
    afterAuth: async ({ session, admin }) => {
      try {
        await syncShopPlan(session.shop, toAdminClient(admin));
      } catch (error) {
        console.error(`[stagesync] plan sync failed during install for ${session.shop}`);
        await ensureShop(session.shop);
      }
    },
  },
});

export default shopify;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const registerWebhooks = shopify.registerWebhooks;
export const apiVersion = ApiVersion.October26;
