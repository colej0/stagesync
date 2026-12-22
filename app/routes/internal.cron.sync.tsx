import type { ActionFunctionArgs } from "@remix-run/node";
import { readCronRequest } from "../lib/hmac";
import { jsonResponse } from "../lib/http";
import { runDueSyncs } from "../services/orchestrator.server";

export const loader = () => new Response("Method not allowed", { status: 405 });

export const action = async ({ request }: ActionFunctionArgs) => {
  const read = await readCronRequest(request, process.env.CRON_SECRET);
  if (!read.ok) return read.response;
  const result = await runDueSyncs();
  return jsonResponse({ ok: true, enqueued: result.enqueued.length, processed: result.processed.length });
};
