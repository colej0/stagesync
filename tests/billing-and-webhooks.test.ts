import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { connectionHealth } from "../app/lib/health";
import { managedPricingUrl, planFromLabel, planFromSubscription } from "../app/lib/plans";
import { assertPublicWebhookUrl, isSafeWebhookUrl, shouldSendSummary } from "../app/lib/summary";
import { computeBackoffMs, createThrottledClient } from "../app/lib/throttle";
import { dispatchWebhook, subscriptionFromWebhook, type WebhookStore } from "../app/lib/webhooks";
import { privacySections, SUPPORT_EMAIL, supportSections } from "../app/lib/copy";

describe("plans and summaries", () => {
  it("builds the managed pricing url and maps subscription names", () => {
    expect(managedPricingUrl("Shop.myshopify.com", "stagesync")).toBe(
      "https://admin.shopify.com/store/shop/charges/stagesync/pricing_plans",
    );
    expect(managedPricingUrl("shop.myshopify.com", " ")).toBeNull();
    expect(planFromSubscription({ name: "Agency annual", status: "ACTIVE" })).toBe("AGENCY");
    expect(planFromSubscription({ name: "professional", status: "ACTIVE" })).toBe("PRO");
    expect(planFromSubscription({ name: "Agency", status: "CANCELLED" })).toBe("FREE");
    expect(planFromLabel("pro", "Agency")).toBe("AGENCY");
    expect(shouldSendSummary("AGENCY", "https://hooks.example/stage", "sync")).toBe(true);
    expect(shouldSendSummary("AGENCY", "https://hooks.example/stage", "dry_run")).toBe(false);
    expect(shouldSendSummary("PRO", "https://hooks.example/stage", "sync")).toBe(false);
  });

  it("rejects private webhook targets", async () => {
    expect(isSafeWebhookUrl("http://hooks.example/stage")).toBe(false);
    expect(isSafeWebhookUrl("https://user:pass@hooks.example/stage")).toBe(false);
    expect(isSafeWebhookUrl("https://10.1.2.3/stage")).toBe(false);
    expect(isSafeWebhookUrl("https://localhost/stage")).toBe(false);
    expect(isSafeWebhookUrl("https://metadata.google.internal/stage")).toBe(false);
    await expect(assertPublicWebhookUrl("https://hooks.example/stage", async () => [{ address: "192.168.1.9" }])).rejects.toThrow(/private/i);
    await expect(assertPublicWebhookUrl("https://hooks.example/stage", async () => [{ address: "93.184.216.34" }])).resolves.toBeUndefined();
  });
});

describe("webhook dispatch", () => {
  it("acknowledges customer topics without store writes and maps subscription updates", async () => {
    const calls: string[] = [];
    const store = trackingStore(calls);
    expect(await dispatchWebhook({ topic: "customers/data_request", shop: "a.myshopify.com", payload: { customer: { id: 1 } }, store, now: new Date() })).toEqual({
      action: "no_customer_data",
    });
    expect(await dispatchWebhook({ topic: "customers/redact", shop: "a.myshopify.com", payload: {}, store, now: new Date() })).toEqual({
      action: "no_customer_data",
    });
    expect(calls).toEqual([]);

    const cancelled = subscriptionFromWebhook({ app_subscription: { name: "Pro", status: "CANCELLED", admin_graphql_api_id: "gid://sub/1" } });
    expect(cancelled.plan).toBe("FREE");
    const active = subscriptionFromWebhook({ name: "Agency", status: "ACTIVE" });
    expect(active.plan).toBe("AGENCY");
    await dispatchWebhook({ topic: "app_subscriptions/update", shop: "a.myshopify.com", payload: { name: "Pro", status: "ACTIVE" }, store, now: new Date() });
    expect(calls).toContain("subscription:PRO");
    await dispatchWebhook({ topic: "shop/redact", shop: "a.myshopify.com", payload: {}, store, now: new Date() });
    expect(calls).toContain("redact");
    expect(await dispatchWebhook({ topic: "app/uninstalled", shop: "", payload: {}, store, now: new Date() })).toEqual({ action: "ignored" });
  });
});

describe("throttle", () => {
  it("waits when the bucket is low and retries a throttled response", async () => {
    expect(computeBackoffMs({ maximumAvailable: 1000, currentlyAvailable: 800, restoreRate: 50 }, 0, false)).toBe(0);
    expect(computeBackoffMs({ maximumAvailable: 1000, currentlyAvailable: 0, restoreRate: 50 }, 0, true)).toBe(8000);
    expect(computeBackoffMs(undefined, 2, true)).toBe(2000);

    const sleeps: number[] = [];
    let calls = 0;
    const client = createThrottledClient(
      {
        async graphql() {
          calls += 1;
          if (calls < 3) {
            return { errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }] };
          }
          return { data: { ok: true } };
        },
      },
      async (ms) => {
        sleeps.push(ms);
      },
    );
    const result = await client.graphql("query { shop { name } }");
    expect(result.data).toEqual({ ok: true });
    expect(calls).toBe(3);
    expect(sleeps.length).toBe(2);
  });
});

describe("connection health", () => {
  it("reports disconnected, reauth, and healthy pairs", () => {
    expect(connectionHealth({ status: "DISCONNECTED", sourceUninstalled: false, destinationUninstalled: false, sourceSession: true, destinationSession: true }).state).toBe("disconnected");
    expect(connectionHealth({ status: "CONNECTED", sourceUninstalled: true, destinationUninstalled: false, sourceSession: true, destinationSession: true }).state).toBe("reauth_required");
    expect(connectionHealth({ status: "CONNECTED", sourceUninstalled: false, destinationUninstalled: false, sourceSession: true, destinationSession: false }).state).toBe("reauth_required");
    expect(connectionHealth({ status: "CONNECTED", sourceUninstalled: false, destinationUninstalled: false, sourceSession: true, destinationSession: true }).state).toBe("healthy");
  });
});

describe("app store surface", () => {
  it("declares the embedded scopes and the public privacy copy", () => {
    const toml = readFileSync(new URL("../shopify.app.toml", import.meta.url), "utf8");
    const scopes = toml.match(/scopes = "([^"]+)"/)?.[1] ?? "";
    expect(toml).toContain("embedded = true");
    expect(toml).toContain('api_version = "2026-10"');
    expect(scopes).toBe("write_products,write_online_store_navigation,write_content,write_metaobject_definitions,write_metaobjects");
    expect(scopes).not.toMatch(/customer|order|theme/);
    expect(toml).toContain("customers/data_request");
    expect(toml).toContain("customers/redact");
    expect(toml).toContain("shop/redact");
    const privacy = privacySections.flatMap((section) => section.paragraphs).join(" ");
    const support = supportSections.flatMap((section) => section.paragraphs).join(" ");
    expect(privacy).toContain(SUPPORT_EMAIL);
    expect(privacy.toLowerCase()).toContain("does not request access to customers");
    expect(support).toContain("10-item");
    expect(SUPPORT_EMAIL).toBe("linewire@mail.grokbot.com");
  });
});

function trackingStore(calls: string[]): WebhookStore {
  return {
    async markUninstalled() {
      calls.push("uninstalled");
    },
    async redactShop() {
      calls.push("redact");
    },
    async updateScopes() {
      calls.push("scopes");
    },
    async updateSubscription(_shop, subscription) {
      calls.push(`subscription:${subscription.plan}`);
    },
  };
}
