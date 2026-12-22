import type { LoaderFunctionArgs } from "@remix-run/node";
import { jsonResponse } from "../lib/http";

export const loader = (_args: LoaderFunctionArgs) => {
  return jsonResponse({ ok: true, service: "stagesync" });
};
