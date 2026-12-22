import { createHmac } from "node:crypto";

const appUrl = process.env.SHOPIFY_APP_URL;
const secret = process.env.CRON_SECRET;

if (!appUrl || !secret) {
  console.error("SHOPIFY_APP_URL and CRON_SECRET are required");
  process.exit(1);
}

const body = JSON.stringify({ source: "render-cron" });
const timestamp = Math.floor(Date.now() / 1000).toString();
const signature = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
const endpoint = new URL("/internal/cron/sync", appUrl.endsWith("/") ? appUrl : `${appUrl}/`);

const response = await fetch(endpoint, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-stagesync-cron-timestamp": timestamp,
    "x-stagesync-cron-signature": signature,
  },
  body,
});

const text = await response.text();
console.log(response.status, text);
if (!response.ok) process.exit(1);
