import prisma from "../db.server";
import { dispatchWebhook, type WebhookStore } from "../lib/webhooks";

export function prismaWebhookStore(): WebhookStore {
  return {
    async markUninstalled(shop, at) {
      await prisma.session.deleteMany({ where: { shop } });
      await prisma.shop.updateMany({
        where: { domain: shop },
        data: { uninstalledAt: at, subscriptionStatus: "UNINSTALLED" },
      });
      await prisma.storePair.updateMany({
        where: {
          status: "CONNECTED",
          OR: [{ sourceShop: { domain: shop } }, { destinationShop: { domain: shop } }],
        },
        data: { scheduleEnabled: false },
      });
    },
    async redactShop(shop) {
      await prisma.session.deleteMany({ where: { shop } });
      await prisma.shop.deleteMany({ where: { domain: shop } });
    },
    async updateScopes(shop, scopes) {
      await prisma.session.updateMany({ where: { shop }, data: { scope: scopes.join(",") } });
    },
    async updateSubscription(shop, subscription) {
      await prisma.shop.upsert({
        where: { domain: shop },
        create: {
          domain: shop,
          plan: subscription.plan,
          subscriptionId: subscription.subscriptionId,
          subscriptionName: subscription.name,
          subscriptionStatus: subscription.status,
        },
        update: {
          plan: subscription.plan,
          subscriptionId: subscription.subscriptionId,
          subscriptionName: subscription.name,
          subscriptionStatus: subscription.status,
        },
      });
    },
  };
}

export async function applyWebhook(topic: string, shop: string, payload: unknown, now = new Date()) {
  return dispatchWebhook({ topic, shop, payload, store: prismaWebhookStore(), now });
}
