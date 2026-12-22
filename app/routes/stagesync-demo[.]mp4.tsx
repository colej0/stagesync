import type { LoaderFunctionArgs } from "@remix-run/node";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Serves the App Store screencast at /stagesync-demo.mp4.
// Remix serves public/ assets from build/client in production, so look in both places.
export const loader = (_args: LoaderFunctionArgs) => {
  const root = process.cwd();
  const candidates = [
    join(root, "build", "client", "stagesync-demo.mp4"),
    join(root, "public", "stagesync-demo.mp4"),
  ];
  let body: Buffer | null = null;
  for (const path of candidates) {
    if (existsSync(path)) {
      body = readFileSync(path);
      break;
    }
  }
  if (!body) {
    const b64 = join(root, "public", "stagesync-demo.mp4.b64");
    if (existsSync(b64)) body = Buffer.from(readFileSync(b64, "utf8"), "base64");
  }
  if (!body) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(body.length),
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=3600",
    },
  });
};
