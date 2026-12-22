import { describe, expect, it } from "vitest";
import { enforceItemCap } from "../app/lib/cap";
import { buildCollectionMutation } from "../app/lib/collections";
import { planDefinitionUpdate } from "../app/lib/definitions";
import { remapMenuItems } from "../app/lib/menus";
import { buildProductSetVariables } from "../app/lib/product-input";
import { remapMetaobjectFields } from "../app/lib/references";
import { emptySnapshot, planRollback, snapshotFromRecords } from "../app/lib/rollback";
import { executeSyncPlan, itemsToPersist } from "../app/lib/runner";
import { isDailySyncDue, isStaleRun, selectDuePairs, sortQueuedRuns } from "../app/lib/schedule";
import { DEFAULT_RESOURCE_CONFIG, type CollectionPayload, type MenuItemNode, type ProductPayload } from "../app/lib/types";
import { product, productPayload, record } from "./helpers";

describe("free item cap", () => {
  it("blocks a sync over 10 creates and updates, and still previews it", () => {
    const entries = Array.from({ length: 12 }, (_, index) => ({
      type: "product" as const,
      title: `Item ${index}`,
      action: index === 0 ? ("unchanged" as const) : ("create" as const),
      matchedBy: "none" as const,
      sourceMatchKey: `item-${index}`,
      destMatchKey: null,
    }));
    const sync = enforceItemCap("FREE", entries, "sync");
    const preview = enforceItemCap("FREE", entries, "dry_run");
    expect(sync.ok).toBe(false);
    if (!sync.ok) {
      expect(sync.billable).toBe(11);
      expect(sync.message).toContain("10");
      expect(sync.message).toContain("11");
    }
    expect(preview.ok).toBe(true);
    if (preview.ok) expect(preview.warning).toContain("Dry-run");
    expect(enforceItemCap("PRO", entries, "sync").ok).toBe(true);
  });
});

describe("sync runner", () => {
  it("writes in dependency order and snapshots structural changes before the first write", async () => {
    const order: string[] = [];
    let writes = 0;
    const result = await executeSyncPlan({
      mode: "sync",
      plan: "PRO",
      config: DEFAULT_RESOURCE_CONFIG,
      source: [record("redirect", "/a", { path: "/a", target: "/b" }), record("metaobject_definition", "look", definition("look"))],
      destination: [],
      snapshot: async () => {
        order.push(`snapshot:${writes}`);
        return emptySnapshot("2026-01-01T00:00:00.000Z");
      },
      writer: {
        async upsert(request) {
          writes += 1;
          order.push(request.record.type);
          return { id: `gid://${request.record.matchKey}` };
        },
      },
    });
    expect(result.status).toBe("succeeded");
    expect(order).toEqual(["snapshot:0", "metaobject_definition", "redirect"]);
    expect(result.snapshot?.redirects).toHaveLength(0);
  });

  it("does not write when the free cap or a field exclusion blocks the run", async () => {
    let writes = 0;
    const source = Array.from({ length: 11 }, (_, index) => record("page", `page-${index}`, page(index)));
    const capped = await executeSyncPlan({
      mode: "sync",
      plan: "FREE",
      config: DEFAULT_RESOURCE_CONFIG,
      source,
      destination: [],
      writer: { async upsert() { writes += 1; return { id: "gid://nope" }; } },
    });
    expect(capped.status).toBe("blocked");
    expect(capped.blockedReason).toBe("cap");
    expect(capped.items).toEqual([]);
    expect(writes).toBe(0);

    const excluded = await executeSyncPlan({
      mode: "sync",
      plan: "FREE",
      config: { ...DEFAULT_RESOURCE_CONFIG, skipPrice: true },
      source: [product("hat")],
      destination: [],
      writer: { async upsert() { writes += 1; return { id: "gid://nope" }; } },
    });
    expect(excluded.blockedReason).toBe("exclusions");
    expect(writes).toBe(0);
  });

  it("continues after an item error and writes nothing on a second identical run", async () => {
    const source = [product("good"), product("bad")];
    const first = await executeSyncPlan({
      mode: "sync",
      plan: "PRO",
      config: DEFAULT_RESOURCE_CONFIG,
      source,
      destination: [],
      writer: {
        async upsert(request) {
          if (request.record.matchKey === "bad") throw new Error("destination rejected the product");
          return { id: "gid://good" };
        },
      },
    });
    expect(first.status).toBe("failed");
    expect(first.items.find((item) => item.sourceMatchKey === "good")?.status).toBe("create");
    expect(first.items.find((item) => item.sourceMatchKey === "bad")?.status).toBe("failed");

    let secondWrites = 0;
    const second = await executeSyncPlan({
      mode: "sync",
      plan: "PRO",
      config: DEFAULT_RESOURCE_CONFIG,
      source,
      destination: source,
      writer: { async upsert() { secondWrites += 1; return { id: "gid://again" }; } },
    });
    expect(second.summary.unchanged).toBe(2);
    expect(secondWrites).toBe(0);
  });

  it("samples unchanged rows and keeps every change", () => {
    const unchanged = Array.from({ length: 60 }, (_, index) => item("unchanged", index));
    const changed = [item("create", 1), item("update", 2)];
    expect(itemsToPersist([...unchanged, ...changed])).toHaveLength(52);
  });
});

describe("field and reference rules", () => {
  it("keeps the destination price, omits inventory, and attaches files only when creating", () => {
    const source = productPayload("hat", {
      media: [{ url: "https://cdn.example/hat.jpg", alt: "Hat", contentType: "IMAGE" }],
      metafields: [{ namespace: "shopify", key: "color", type: "single_line_text_field", value: "red" }],
    });
    const destination = productPayload("hat");
    (destination.variants[0] as ProductPayload["variants"][number]).price = "40.00";
    const updated = buildProductSetVariables({
      source,
      destination,
      destinationId: "gid://product/1",
      rules: { skipPrice: true, skipInventory: true },
      action: "update",
      locationId: "gid://location/1",
    });
    const variant = (updated.input.variants as Array<Record<string, unknown>>)[0];
    expect(variant?.price).toBe("40.00");
    expect(variant?.inventoryQuantities).toBeUndefined();
    expect(updated.input.files).toBeUndefined();
    expect(updated.skippedMetafields).toContain("shopify.color");

    const created = buildProductSetVariables({
      source,
      destination: null,
      destinationId: null,
      rules: { skipPrice: false, skipInventory: false },
      action: "create",
      locationId: "gid://location/1",
    });
    expect(created.input.files).toEqual([{ originalSource: "https://cdn.example/hat.jpg", alt: "Hat", contentType: "IMAGE" }]);
    expect((created.input.variants as Array<Record<string, unknown>>)[0]?.inventoryQuantities).toEqual([
      { locationId: "gid://location/1", name: "available", quantity: 4 },
    ]);
  });

  it("refuses a collection whose products are missing and a definition whose field type changed", () => {
    const collection = buildCollectionMutation({
      payload: collectionPayload(["missing-hat"]),
      destinationId: null,
      destinationSourceIds: [],
      productIdByHandle: new Map(),
    });
    expect(collection).toEqual({ error: expect.stringContaining("missing-hat") });

    const planned = planDefinitionUpdate(definition("look", "number_integer"), definition("look", "single_line_text_field"));
    expect(planned.ok).toBe(false);
    if (!planned.ok) expect(planned.error).toContain("will not delete entries");
  });

  it("remaps menus to destination ids, drops a fourth level, and converts a policy link", () => {
    const ids = new Map([["product:hat", "gid://product/hat"]]);
    const items: MenuItemNode[] = [
      {
        title: "Hat",
        type: "PRODUCT",
        url: "https://source.example/products/hat",
        resourceHandle: "hat",
        tags: [],
        items: [nested("Level 2", nested("Level 3", nested("Level 4", [])))],
      },
      { title: "Policy", type: "SHOP_POLICY", url: "https://source.example/policies/privacy", resourceHandle: null, tags: [], items: [] },
      { title: "Home", type: "FRONTPAGE", url: null, resourceHandle: null, tags: [], items: [] },
    ];
    const remapped = remapMenuItems(items, ids);
    expect(remapped[0]).toMatchObject({ type: "PRODUCT", resourceId: "gid://product/hat" });
    expect(remapped[0]?.items[0]?.items[0]?.items).toEqual([]);
    expect(remapped[0]?.items[0]?.items[0]?.title).toBe("Level 3");
    expect(remapped[1]).toMatchObject({ type: "HTTP", url: "https://source.example/policies/privacy" });
    expect(remapped[2]).toMatchObject({ type: "FRONTPAGE" });
    expect(remapMenuItems([{ title: "Secret", type: "SHOP_POLICY", url: "shopify://policies/privacy", resourceHandle: null, tags: [], items: [] }], ids)).toEqual([]);
  });

  it("does not copy an unresolved metaobject gid", () => {
    const remapped = remapMetaobjectFields(
      [{ key: "related", value: "gid://shopify/Product/1", type: "product_reference", reference: null }],
      new Map(),
    );
    expect(remapped.unresolved).toEqual(["related"]);
    expect(remapped.fields).toEqual([]);
  });
});

describe("rollback", () => {
  it("recreates a missing record, updates a changed one with live source ids, and deletes a new one", () => {
    const savedCollection = record("collection", "summer", { ...collectionPayload(["hat"]), sourceIds: ["old"] });
    const liveCollection = record("collection", "summer", { ...collectionPayload(["hat"]), title: "Summer sale", sourceIds: ["live-source"] });
    const saved = snapshotFromRecords([savedCollection, record("redirect", "/a", { path: "/a", target: "/b" })], "t0");
    const current = snapshotFromRecords(
      [liveCollection, record("redirect", "/a", { path: "/a", target: "/b" }), record("menu", "main", { handle: "main", title: "Main", items: [] })],
      "t1",
    );
    const operations = planRollback(saved, current);
    expect(operations).toEqual([
      expect.objectContaining({ resource: "collection", action: "update", shopifyId: liveCollection.shopifyId, destinationSourceIds: ["live-source"] }),
      expect.objectContaining({ resource: "menu", action: "delete", matchKey: "main" }),
    ]);
  });
});

describe("schedule", () => {
  it("waits for the next slot after a late enable and runs agency before pro", () => {
    const now = new Date("2026-04-02T15:00:00.000Z");
    expect(
      isDailySyncDue({
        now,
        scheduleHourUtc: 6,
        enabledAt: new Date("2026-04-02T07:00:00.000Z"),
        lastScheduledAt: null,
      }),
    ).toBe(false);
    expect(
      isDailySyncDue({
        now,
        scheduleHourUtc: 6,
        enabledAt: new Date("2026-04-01T00:00:00.000Z"),
        lastScheduledAt: new Date("2026-04-02T06:00:00.000Z"),
      }),
    ).toBe(false);
    expect(
      isDailySyncDue({
        now,
        scheduleHourUtc: 6,
        enabledAt: new Date("2026-04-01T00:00:00.000Z"),
        lastScheduledAt: null,
      }),
    ).toBe(true);

    const due = selectDuePairs(
      [
        duePair("pro", "PRO"),
        duePair("free", "FREE"),
        duePair("agency", "AGENCY"),
      ],
      now,
    );
    expect(due.map((pair) => pair.id)).toEqual(["agency", "pro"]);
    expect(isStaleRun(new Date(now.getTime() - 31 * 60 * 1000), now)).toBe(true);
    expect(isStaleRun(new Date(now.getTime() - 10 * 60 * 1000), now)).toBe(false);
    expect(sortQueuedRuns([
      { id: "late", priority: false, createdAt: new Date("2026-04-02T01:00:00.000Z"), status: "QUEUED" },
      { id: "first", priority: true, createdAt: new Date("2026-04-02T02:00:00.000Z"), status: "QUEUED" },
      { id: "done", priority: true, createdAt: now, status: "SUCCEEDED" },
    ]).map((run) => run.id)).toEqual(["first", "late"]);
  });
});

function definition(type: string, fieldType = "single_line_text_field") {
  return {
    type,
    name: type,
    description: null,
    displayNameKey: "title",
    fields: [{ key: "title", name: "Title", type: fieldType, required: true, description: null }],
  };
}

function page(index: number) {
  return { handle: `page-${index}`, title: `Page ${index}`, body: "", isPublished: true, templateSuffix: null };
}

function collectionPayload(productHandles: string[]): CollectionPayload {
  return {
    handle: "summer",
    title: "Summer",
    descriptionHtml: "",
    sortOrder: "MANUAL",
    templateSuffix: null,
    sourceIds: [],
    sources: [{ title: "Manual", targetType: "PRODUCTS", matchType: "ANY", conditions: [], productHandles }],
    unsupportedCondition: null,
    productHandles,
  };
}

function nested(title: string, child: MenuItemNode | MenuItemNode[]): MenuItemNode {
  return {
    title,
    type: "HTTP",
    url: "https://example.com/page",
    resourceHandle: null,
    tags: [],
    items: Array.isArray(child) ? child : [child],
  };
}

function item(status: "create" | "update" | "unchanged", index: number) {
  return {
    type: "product" as const,
    title: String(index),
    action: status,
    matchedBy: "handle" as const,
    sourceMatchKey: `${status}-${index}`,
    destMatchKey: null,
    status,
    destId: null,
    error: null,
    warning: null,
  };
}

function duePair(id: string, plan: "FREE" | "PRO" | "AGENCY") {
  return {
    id,
    plan,
    status: "CONNECTED" as const,
    scheduleEnabled: true,
    scheduleHourUtc: 6,
    scheduleEnabledAt: new Date("2026-04-01T00:00:00.000Z"),
    lastScheduledAt: null,
    sourceUninstalled: false,
    destinationUninstalled: false,
  };
}
