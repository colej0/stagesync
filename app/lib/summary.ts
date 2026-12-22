import { lookup } from "node:dns/promises";
import type { PlanTier } from "./types";

export function shouldSendSummary(plan: PlanTier, webhookUrl: string | null, mode: "dry_run" | "sync" | "rollback"): boolean {
  return plan === "AGENCY" && Boolean(webhookUrl) && mode !== "dry_run";
}

export function isSafeWebhookUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal") {
    return false;
  }
  if (isIpLiteral(host) && isPrivateIp(host)) return false;
  return true;
}

export async function assertPublicWebhookUrl(
  raw: string,
  lookupImpl: (hostname: string) => Promise<Array<{ address: string }>> = async (hostname) => lookup(hostname, { all: true }),
): Promise<void> {
  if (!isSafeWebhookUrl(raw)) throw new Error("Webhook URL must be a public https URL.");
  const url = new URL(raw);
  if (isIpLiteral(url.hostname) && isPrivateIp(url.hostname)) {
    throw new Error("Webhook URL must not use a private address.");
  }
  if (!isIpLiteral(url.hostname)) {
    const records = await lookupImpl(url.hostname);
    if (records.some((record) => isPrivateIp(record.address))) {
      throw new Error("Webhook host resolves to a private address.");
    }
  }
}

export function isPrivateIp(address: string): boolean {
  const ip = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (ip === "::1" || ip === "0.0.0.0" || ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd")) return true;
  const parts = ip.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isIpLiteral(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
}

export async function postRunSummary(
  url: string,
  payload: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; status: number }> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "StageSync" },
    body: JSON.stringify(payload),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  return { ok: response.ok, status: response.status };
}
