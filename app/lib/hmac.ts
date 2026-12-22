import { createHmac, timingSafeEqual } from "node:crypto";
import { jsonResponse } from "./http";

export const CRON_WINDOW_MS = 5 * 60 * 1000;

export function verifyShopifyWebhookHmac(rawBody: string, header: string | null, secret: string | undefined): boolean {
  if (!header || !secret) return false;
  const digest = createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
  return safeEqual(digest, header.trim());
}

export function signCronRequest(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export function verifyCronRequest(input: {
  secret: string | undefined;
  timestamp: string | null;
  signature: string | null;
  body: string;
  nowMs?: number;
  windowMs?: number;
}): { ok: true } | { ok: false; reason: "missing" | "timestamp" | "replay" | "signature" } {
  if (!input.secret || !input.timestamp || !input.signature) return { ok: false, reason: "missing" };
  if (!/^\d{10,13}$/.test(input.timestamp)) return { ok: false, reason: "timestamp" };
  const timestampMs = input.timestamp.length >= 13 ? Number(input.timestamp) : Number(input.timestamp) * 1000;
  const now = input.nowMs ?? Date.now();
  if (!Number.isFinite(timestampMs) || Math.abs(now - timestampMs) > (input.windowMs ?? CRON_WINDOW_MS)) {
    return { ok: false, reason: "replay" };
  }
  const expected = signCronRequest(input.secret, input.timestamp, input.body);
  if (!safeEqual(expected, input.signature.trim())) return { ok: false, reason: "signature" };
  return { ok: true };
}

export function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}

export async function readShopifyWebhook(
  request: Request,
  secret: string | undefined,
): Promise<{ ok: true; shop: string; topic: string; payload: unknown } | { ok: false; response: Response }> {
  const rawBody = await request.text();
  const valid = verifyShopifyWebhookHmac(rawBody, request.headers.get("x-shopify-hmac-sha256"), secret);
  if (!valid) return { ok: false, response: jsonResponse({ ok: false }, 401) };
  let payload: unknown = {};
  if (rawBody) {
    try {
      payload = JSON.parse(rawBody);
    } catch {
      payload = {};
    }
  }
  return {
    ok: true,
    shop: (request.headers.get("x-shopify-shop-domain") || "").toLowerCase(),
    topic: (request.headers.get("x-shopify-topic") || "").toLowerCase(),
    payload,
  };
}

export async function readCronRequest(
  request: Request,
  secret: string | undefined,
  nowMs = Date.now(),
): Promise<{ ok: true; payload: unknown } | { ok: false; response: Response }> {
  const rawBody = await request.text();
  const verified = verifyCronRequest({
    secret,
    timestamp: request.headers.get("x-stagesync-cron-timestamp"),
    signature: request.headers.get("x-stagesync-cron-signature"),
    body: rawBody,
    nowMs,
  });
  if (!verified.ok) return { ok: false, response: jsonResponse({ ok: false }, 401) };
  let payload: unknown = {};
  if (rawBody) {
    try {
      payload = JSON.parse(rawBody);
    } catch {
      payload = {};
    }
  }
  return { ok: true, payload };
}
