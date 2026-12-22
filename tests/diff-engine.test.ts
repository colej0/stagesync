import { describe, expect, it } from "vitest";
import { diffRecords } from "../app/lib/diff";
import { orderDiffEntries } from "../app/lib/order";
import { SYNC_DEPENDENCY_ORDER } from "../app/lib/types";
import type { ProductVariantPayload } from "../app/lib/types";
import { product, record } from "./helpers";

describe("diff matching", () => {
  it("matches products by handle before sku, then falls back to sku", () => {
    const sourcePayload = product("new-handle", {
      variants: [variant("SHARED", "12.00")],
    });
    const byHandle = product("new-handle", { variants: [variant("OTHER", "9.00")] });
    const bySku = product("old-handle", { variants: [variant("SHARED", "9.00")] });
    const handleMatch = diffRecords([sourcePayload], [byHandle, bySku]);
    expect(handleMatch).toHaveLength(1);
    expect(handleMatch[0]).toMatchObject({ action: "update", matchedBy: "handle", destMatchKey: "new-handle" });

    const skuOnly = product("fresh", { variants: [variant("SHARED", "12.00")] });
    const skuMatch = diffRecords([skuOnly], [bySku]);
    expect(skuMatch[0]).toMatchObject({ action: "update", matchedBy: "sku", destMatchKey: "old-handle" });
  });

  it("matches redirects by path and leaves destination-only records alone", () => {
    const entries = diffRecords(
      [record("redirect", "/old", { path: "/old", target: "/new" })],
      [record("redirect", "/old", { path: "/old", target: "/new" }), record("redirect", "/extra", { path: "/extra", target: "/" })],
    );
    expect(entries).toEqual([
      expect.objectContaining({ action: "unchanged", matchedBy: "path", sourceMatchKey: "/old" }),
    ]);
  });

  it("treats a price-only product change as unchanged when price is skipped, and still updates a title", () => {
    const source = product("hat", { variants: [variant("hat-sku", "20.00")] });
    const destination = product("hat", { variants: [variant("hat-sku", "10.00")] });
    expect(diffRecords([source], [destination], { skipPrice: true, skipInventory: false })[0]?.action).toBe("unchanged");
    const renamed = product("hat", { title: "Cap", variants: [variant("hat-sku", "20.00")] });
    expect(diffRecords([renamed], [destination], { skipPrice: true, skipInventory: false })[0]?.action).toBe("update");
  });

  it("orders work by dependency and then match key", () => {
    const entries = orderDiffEntries(
      diffRecords(
        [
          record("redirect", "/b", { path: "/b", target: "/x" }),
          record("product", "zeta"),
          record("metaobject_definition", "look"),
          record("menu", "main"),
          record("product", "alpha"),
        ],
        [],
      ),
    );
    expect(entries.map((entry) => entry.type)).toEqual(["metaobject_definition", "product", "product", "menu", "redirect"]);
    expect(entries.map((entry) => entry.sourceMatchKey)).toEqual(["look", "alpha", "zeta", "main", "/b"]);
    expect(SYNC_DEPENDENCY_ORDER[0]).toBe("metaobject_definition");
  });
});

function variant(sku: string, price: string): ProductVariantPayload {
  return {
    sku,
    title: "Default Title",
    barcode: null,
    price,
    compareAtPrice: null,
    selectedOptions: [{ name: "Title", value: "Default Title" }],
    inventoryQuantity: 1,
  };
}
