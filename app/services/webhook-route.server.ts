import type { ActionFunctionArgs } from "@remix-run/node";
import { readShopifyWebhook } from "../lib/hmac";
import { jsonResponse } from "../lib/http";
import { applyWebhook } from "./webhooks.server";

export const loader = () => new Response("Method not allowed", { status: 405 });

export const action = async ({ request }: ActionFunctionArgs) => {
  const read = await readShopifyWebhook(request, process.env.SHOPIFY_API_SECRET);
  if (!read.ok) return read.response;
  await applyWebhook(read.topic, read.shop, read.payload);
  return jsonResponse({ ok: true });
};
