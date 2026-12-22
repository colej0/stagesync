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
  storePair: { findFirst: vi.fn(), update: vi.fn() },
  syncRun: { create: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
  syncRunItem: { createMany: vi.fn() },
  $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
  $queryRaw: vi.fn(),
}));
const admin = vi.hoisted(() => ({ unauthenticatedAdmin: vi.fn() }));

vi.mock("../app/db.server", () => ({ default: db }));
vi.mock("../app/shopify.server", () => ({ unauthenticated: { admin: admin.unauthenticatedAdmin } }));

import { runDryRun, startSync } from "../app/services/orchestrator.server";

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


type GqlBody = { data?: Record<string, unknown>; errors?: Array<{ message: string }> };

function productNode(handle: string) {
  return {
    id: "gid://shopify/Product/" + handle,
    handle,
    title: handle,
    descriptionHtml: "<p>copy</p>",
    vendor: "Stage",
    productType: "Widget",
    tags: [],
    status: "ACTIVE",
    seo: { title: null, description: null },
    options: [{ name: "Title", values: ["Default Title"] }],
    media: { nodes: [] },
    variants: {
      nodes: [
        {
          id: "gid://shopify/ProductVariant/" + handle,
          sku: handle + "-sku",
          title: "Default Title",
          price: "10.00",
          compareAtPrice: null,
          barcode: null,
          inventoryQuantity: 4,
          selectedOptions: [{ name: "Title", value: "Default Title" }],
        },
      ],
    },
    metafields: { nodes: [] },
  };
}

function pageNode(handle: string) {
  return { id: "gid://shopify/Page/" + handle, handle, title: handle, body: "<p>hi</p>", isPublished: true, templateSuffix: null };
}

function fakeShop(catalog: { products?: unknown[]; pages?: unknown[] }, options: { denyLocations?: boolean } = {}) {
  const calls: Array<{ query: string; variables?: Record<string, unknown> }> = [];
  const respond = (query: string, variables?: Record<string, unknown>): GqlBody => {
    if (query.includes("query StageSyncLocation")) {
      if (options.denyLocations) return { errors: [{ message: "Access denied for locations field." }] };
      return { data: { locations: { nodes: [{ id: "gid://shopify/Location/1", isActive: true }] } } };
    }
    if (query.includes("query StageSyncProducts")) return { data: { products: { nodes: catalog.products ?? [] } } };
    if (query.includes("query StageSyncPages")) return { data: { pages: { nodes: catalog.pages ?? [] } } };
    if (query.includes("mutation StageSyncProductSet")) {
      const input = (variables?.input ?? {}) as { handle?: string };
      return { data: { productSet: { product: { id: "gid://shopify/Product/new-" + input.handle }, userErrors: [] } } };
    }
    if (query.includes("mutation StageSyncPageCreate")) {
      const page = (variables?.page ?? {}) as { handle?: string };
      return { data: { pageCreate: { page: { id: "gid://shopify/Page/new-" + page.handle }, userErrors: [] } } };
    }
    return { data: {} };
  };
  return {
    calls,
    admin: {
      graphql: vi.fn(async (query: string, opts?: { variables?: Record<string, unknown> }) => {
        calls.push({ query, variables: opts?.variables });
        const body = respond(query, opts?.variables);
        return { json: async () => body, headers: new Headers(), ok: true, status: 200 };
      }),
    },
  };
}

describe("live sync and destination locations", () => {
  const productsOnly = {
    products: true,
    collections: false,
    menus: false,
    pages: false,
    blogs: false,
    metaobjects: false,
    redirects: false,
    skipPrice: false,
    skipInventory: false,
  };

  function setupPair(resourceConfig: unknown, source: ReturnType<typeof fakeShop>, destination: ReturnType<typeof fakeShop>) {
    const pair = {
      id: "pair1",
      status: "CONNECTED",
      resourceConfig,
      webhookUrl: null,
      sourceShop: { domain: "src.myshopify.com", plan: "FREE", uninstalledAt: null },
      destinationShop: { domain: "dst.myshopify.com", plan: "FREE", uninstalledAt: null },
    };
    db.storePair.findFirst.mockResolvedValue(pair);
    db.syncRun.create.mockResolvedValue({ id: "run1" });
    db.syncRun.findUnique.mockResolvedValue({ id: "run1", storePairId: "pair1", planAtRun: "FREE", storePair: pair });
    db.syncRun.update.mockResolvedValue({});
    db.syncRun.updateMany.mockResolvedValue({ count: 1 });
    db.syncRunItem.createMany.mockResolvedValue({ count: 0 });
    db.storePair.update.mockResolvedValue({});
    (db.syncRun as unknown as { findFirst: ReturnType<typeof vi.fn> }).findFirst = vi.fn().mockResolvedValue(null);
    db.$queryRaw.mockResolvedValueOnce([{ id: "run1" }]).mockResolvedValue([]);
    admin.unauthenticatedAdmin.mockImplementation(async (domain: string) => ({
      admin: domain === "src.myshopify.com" ? source.admin : destination.admin,
    }));
  }

  const locationCalls = (shop: ReturnType<typeof fakeShop>) =>
    shop.calls.filter((call) => call.query.includes("query StageSyncLocation"));
  const writes = (shop: ReturnType<typeof fakeShop>) => shop.calls.filter((call) => call.query.includes("mutation "));
  const variantsOf = (write: { variables?: Record<string, unknown> } | undefined) =>
    ((write?.variables?.input ?? {}) as { variants?: Array<Record<string, unknown>> }).variants ?? [];
  const finalRun = () => db.syncRun.update.mock.calls.at(-1)?.[0]?.data;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("succeeds when the destination denies the locations query, syncing products without inventory quantities", async () => {
    const source = fakeShop({ products: [productNode("alpha"), productNode("beta")] });
    const destination = fakeShop({}, { denyLocations: true });
    setupPair(productsOnly, source, destination);
    await expect(startSync("pair1", "src.myshopify.com")).resolves.toEqual({ runId: "run1" });
    expect(locationCalls(destination)).toHaveLength(1);
    const productWrites = writes(destination).filter((call) => call.query.includes("StageSyncProductSet"));
    expect(productWrites).toHaveLength(2);
    for (const write of productWrites) {
      const variants = variantsOf(write);
      expect(variants.length).toBeGreaterThan(0);
      for (const variant of variants) expect(variant).not.toHaveProperty("inventoryQuantities");
    }
    expect(finalRun().status).toBe("SUCCEEDED");
    expect(db.syncRun.updateMany).not.toHaveBeenCalled();
  });

  it("succeeds and never queries locations when products are not selected", async () => {
    const pagesOnly = { ...productsOnly, products: false, pages: true };
    const source = fakeShop({ pages: [pageNode("about"), pageNode("faq")] });
    const destination = fakeShop({}, { denyLocations: true });
    setupPair(pagesOnly, source, destination);
    await expect(startSync("pair1", "src.myshopify.com")).resolves.toEqual({ runId: "run1" });
    expect(locationCalls(destination)).toHaveLength(0);
    expect(writes(destination).filter((call) => call.query.includes("StageSyncPageCreate"))).toHaveLength(2);
    expect(finalRun().status).toBe("SUCCEEDED");
  });

  it("uses the destination location for inventory when the lookup is allowed", async () => {
    const source = fakeShop({ products: [productNode("alpha")] });
    const destination = fakeShop({});
    setupPair(productsOnly, source, destination);
    await startSync("pair1", "src.myshopify.com");
    const write = writes(destination).find((call) => call.query.includes("StageSyncProductSet"));
    expect(variantsOf(write)[0]?.inventoryQuantities).toEqual([
      { locationId: "gid://shopify/Location/1", name: "available", quantity: 4 },
    ]);
  });

  it("blocks an over-cap Free sync with the 10-item message before any locations call or write", async () => {
    const source = fakeShop({ products: Array.from({ length: 11 }, (_, index) => productNode("item-" + index)) });
    const destination = fakeShop({}, { denyLocations: true });
    setupPair(productsOnly, source, destination);
    await expect(startSync("pair1", "src.myshopify.com")).resolves.toEqual({ runId: "run1" });
    expect(locationCalls(destination)).toHaveLength(0);
    expect(locationCalls(source)).toHaveLength(0);
    expect(writes(destination)).toHaveLength(0);
    const run = finalRun();
    expect(run.status).toBe("BLOCKED");
    expect(run.error).toContain("Free plan syncs up to 10 items per run");
    expect(run.error).toContain("This run has 11");
  });
});
