import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { readCronRequest, readShopifyWebhook, signCronRequest, verifyCronRequest, verifyShopifyWebhookHmac } from "../app/lib/hmac";

const secret = "test-secret";

function webhookHeader(body: string, key = secret): string {
  return createHmac("sha256", key).update(body, "utf8").digest("base64");
}

describe("shopify webhook hmac", () => {
  it("accepts an independently signed body and rejects tampering or a missing header", async () => {
    const body = JSON.stringify({ shop_id: 1, shop_domain: "source.myshopify.com" });
    expect(verifyShopifyWebhookHmac(body, webhookHeader(body), secret)).toBe(true);
    expect(verifyShopifyWebhookHmac(body, webhookHeader(body, "other"), secret)).toBe(false);
    expect(verifyShopifyWebhookHmac(`${body} `, webhookHeader(body), secret)).toBe(false);
    expect(verifyShopifyWebhookHmac(body, null, secret)).toBe(false);
    expect(verifyShopifyWebhookHmac(body, webhookHeader(body), undefined)).toBe(false);

    const valid = new Request("https://stagesync.example/webhooks/app/uninstalled", {
      method: "POST",
      headers: {
        "x-shopify-hmac-sha256": webhookHeader(body),
        "x-shopify-shop-domain": "Source.myshopify.com",
        "x-shopify-topic": "APP/UNINSTALLED",
      },
      body,
    });
    const accepted = await readShopifyWebhook(valid, secret);
    expect(accepted.ok).toBe(true);
    if (accepted.ok) {
      expect(accepted.shop).toBe("source.myshopify.com");
      expect(accepted.topic).toBe("app/uninstalled");
    }

    const missing = new Request("https://stagesync.example/webhooks/app/uninstalled", { method: "POST", body });
    const rejected = await readShopifyWebhook(missing, secret);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.response.status).toBe(401);
  });
});

describe("cron hmac", () => {
  const now = Date.parse("2026-06-01T12:00:00.000Z");
  const body = JSON.stringify({ source: "render-cron" });

  function signed(timestamp: string, payload = body, key = secret) {
    const signature = createHmac("sha256", key).update(`${timestamp}.${payload}`).digest("hex");
    return signature;
  }

  it("accepts second and millisecond timestamps inside five minutes", () => {
    const seconds = String(Math.floor((now - 4 * 60 * 1000) / 1000));
    const millis = String(now - 30 * 1000);
    expect(signed(seconds)).toBe(signCronRequest(secret, seconds, body));
    expect(verifyCronRequest({ secret, timestamp: seconds, signature: signed(seconds), body, nowMs: now }).ok).toBe(true);
    expect(verifyCronRequest({ secret, timestamp: millis, signature: signed(millis), body, nowMs: now }).ok).toBe(true);
  });

  it("rejects a six minute replay, a bad signature, and missing headers", async () => {
    const stale = String(Math.floor((now - 6 * 60 * 1000) / 1000));
    expect(verifyCronRequest({ secret, timestamp: stale, signature: signed(stale), body, nowMs: now })).toEqual({
      ok: false,
      reason: "replay",
    });
    const fresh = String(Math.floor(now / 1000));
    const signature = signed(fresh);
    const tampered = `${signature[0] === "0" ? "1" : "0"}${signature.slice(1)}`;
    expect(verifyCronRequest({ secret, timestamp: fresh, signature: tampered, body, nowMs: now }).ok).toBe(false);
    expect(verifyCronRequest({ secret, timestamp: null, signature: null, body, nowMs: now })).toEqual({ ok: false, reason: "missing" });
    expect(verifyCronRequest({ secret, timestamp: "nope", signature: "ab", body, nowMs: now })).toEqual({ ok: false, reason: "timestamp" });

    const request = new Request("https://stagesync.example/internal/cron/sync", {
      method: "POST",
      headers: { "x-stagesync-cron-timestamp": stale, "x-stagesync-cron-signature": signed(stale) },
      body,
    });
    const rejected = await readCronRequest(request, secret, now);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.response.status).toBe(401);
  });
});
