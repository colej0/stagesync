import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { METAOBJECTS } from "../app/shopify/fetch-catalog.server";

// Shopify Admin API 2026-10 MetafieldReference union members (shopify.dev).
const METAFIELD_REFERENCE_MEMBERS = new Set([
  "Article",
  "Collection",
  "Company",
  "Customer",
  "GenericFile",
  "MediaImage",
  "Metaobject",
  "Model3d",
  "Order",
  "Page",
  "Product",
  "ProductVariant",
  "TaxonomyValue",
  "Video",
]);

describe("metaobject reference query", () => {
  it("only spreads types that belong to MetafieldReference", () => {
    const block = METAOBJECTS.slice(METAOBJECTS.indexOf("reference {"));
    const spreads = [...block.matchAll(/\.\.\. on (\w+)/g)].map((match) => match[1]);
    expect(spreads.length).toBeGreaterThan(0);
    expect(spreads).not.toContain("Blog");
    for (const type of spreads) expect(METAFIELD_REFERENCE_MEMBERS.has(type)).toBe(true);
  });
});

describe("embedded app routes", () => {
  it("use Remix <Form> instead of plain <form> so App Bridge adds the session token", () => {
    const dir = join(__dirname, "../app/routes");
    const offenders = readdirSync(dir)
      .filter((name) => name.startsWith("app") && name.endsWith(".tsx"))
      .filter((name) => /<form[\s>]/.test(readFileSync(join(dir, name), "utf8")));
    expect(offenders).toEqual([]);
  });
});

const db = vi.hoisted(() => ({
  storePair: { findFirst: vi.fn() },
  syncRun: { create: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
  syncRunItem: { createMany: vi.fn() },
  $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
}));
const admin = vi.hoisted(() => ({ unauthenticatedAdmin: vi.fn() }));

vi.mock("../app/db.server", () => ({ default: db }));
vi.mock("../app/shopify.server", () => ({ unauthenticated: { admin: admin.unauthenticatedAdmin } }));

import { runDryRun } from "../app/services/orchestrator.server";

describe("dry-run failures", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.storePair.findFirst.mockResolvedValue({
      id: "pair1",
      status: "CONNECTED",
      resourceConfig: null,
      sourceShop: { domain: "src.myshopify.com", plan: "FREE", uninstalledAt: null },
      destinationShop: { domain: "dst.myshopify.com", plan: "FREE", uninstalledAt: null },
    });
    db.syncRun.create.mockResolvedValue({ id: "run1" });
    db.syncRun.updateMany.mockResolvedValue({ count: 1 });
  });

  it("marks the SyncRun FAILED with the error and rethrows", async () => {
    admin.unauthenticatedAdmin.mockRejectedValue(new Error("Fragment on Blog can't be spread inside MetafieldReference"));
    await expect(runDryRun("pair1", "src.myshopify.com")).rejects.toThrow();
    expect(db.syncRun.create).toHaveBeenCalledTimes(1);
    expect(db.syncRun.updateMany).toHaveBeenCalledTimes(1);
    const call = db.syncRun.updateMany.mock.calls[0][0];
    expect(call.where.id).toBe("run1");
    expect(call.data.status).toBe("FAILED");
    expect(call.data.finishedAt).toBeInstanceOf(Date);
    expect(typeof call.data.error).toBe("string");
    expect(call.data.error.length).toBeGreaterThan(0);
  });

  it("leaves a successful dry-run to persistExecution and does not mark it FAILED", async () => {
    const emptyCatalog = {
      graphql: vi.fn(async () => ({
        json: async () => ({ data: {} }),
        headers: new Headers({ "content-type": "application/json" }),
        ok: true,
        status: 200,
      })),
    };
    admin.unauthenticatedAdmin.mockResolvedValue({ admin: emptyCatalog });
    db.syncRun.update.mockResolvedValue({});
    const outcome = await runDryRun("pair1", "src.myshopify.com");
    expect(outcome.runId).toBe("run1");
    expect(db.syncRun.update).toHaveBeenCalled();
    expect(db.syncRun.update.mock.calls[0][0].data.status).toBe("SUCCEEDED");
    expect(db.syncRun.updateMany).not.toHaveBeenCalled();
  });
});

