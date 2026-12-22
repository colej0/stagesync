import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildCollectionMutation } from "../app/lib/collections";
import { normalizeCollection } from "../app/lib/normalize";
import type { CollectionPayload } from "../app/lib/types";

// Response shape returned by StageSyncCollections on Admin API 2026-10:
// title/type/vendor conditions expose `values` + `matchType`, and `relation` is aliased per type.
const collectionNode = {
  id: "gid://shopify/Collection/1",
  handle: "smart",
  title: "Smart",
  descriptionHtml: "",
  sortOrder: "BEST_SELLING",
  templateSuffix: null,
  products: { nodes: [{ handle: "a" }] },
  sources: [
    {
      __typename: "CollectionConditionsSource",
      id: "gid://shopify/CollectionConditionsSource/9",
      title: "Rules",
      targetType: "PRODUCTS",
      inclusion: {
        matchType: "ALL",
        conditions: [
          { __typename: "CollectionSourceInclusionConditionProductTag", tagRelation: "TAGGED_WITH", values: ["sale"], matchType: "ANY" },
          { __typename: "CollectionSourceInclusionConditionProductTitle", titleRelation: "CONTAINS", values: ["shoe", "boot"], matchType: "ANY" },
          { __typename: "CollectionSourceInclusionConditionProductType", typeRelation: "EQUALS", values: ["Shoes"], matchType: "ALL" },
          { __typename: "CollectionSourceInclusionConditionProductVendor", vendorRelation: "NOT_EQUALS", values: ["Acme"], matchType: "ANY" },
          {
            __typename: "CollectionSourceInclusionConditionVariantPrice",
            priceRelation: "GREATER_THAN",
            value: { amount: "10.0", currencyCode: "USD" },
          },
        ],
        selections: { pageInfo: { hasNextPage: false }, nodes: [] },
      },
    },
  ],
};

describe("2026-10 smart collection conditions", () => {
  it("normalizes aliased relations and values lists", () => {
    const record = normalizeCollection(collectionNode)!;
    const payload = record.payload as CollectionPayload;
    expect(payload.unsupportedCondition).toBeNull();
    expect(payload.sourceIds).toEqual(["gid://shopify/CollectionConditionsSource/9"]);
    expect(payload.sources[0].conditions).toEqual([
      { kind: "product_tag", relation: "TAGGED_WITH", matchType: "ANY", values: ["sale"] },
      { kind: "product_title", relation: "CONTAINS", matchType: "ANY", values: ["shoe", "boot"] },
      { kind: "product_type", relation: "EQUALS", matchType: "ALL", values: ["Shoes"] },
      { kind: "product_vendor", relation: "NOT_EQUALS", matchType: "ANY", values: ["Acme"] },
      { kind: "variant_price", relation: "GREATER_THAN", amount: "10.0", currencyCode: "USD" },
    ]);
  });

  it("writes title/type/vendor conditions with values + matchType on create and update", () => {
    const payload = normalizeCollection(collectionNode)!.payload as CollectionPayload;
    const expected = [
      { productTag: { relation: "TAGGED_WITH", values: ["sale"], matchType: "ANY" } },
      { productTitle: { relation: "CONTAINS", values: ["shoe", "boot"], matchType: "ANY" } },
      { productType: { relation: "EQUALS", values: ["Shoes"], matchType: "ALL" } },
      { productVendor: { relation: "NOT_EQUALS", values: ["Acme"], matchType: "ANY" } },
      { variantPrice: { relation: "GREATER_THAN", value: { amount: "10.0", currencyCode: "USD" } } },
    ];
    const created = buildCollectionMutation({ payload, destinationId: null, destinationSourceIds: [], productIdByHandle: new Map() });
    if ("error" in created) throw new Error(created.error);
    expect(created.mutation).toBe("create");
    const createSources = (created.variables.collection as { sources: Array<{ source: { inclusion: { conditions: unknown[] } } }> }).sources;
    expect(createSources[0].source.inclusion.conditions).toEqual(expected);

    const updated = buildCollectionMutation({
      payload,
      destinationId: "gid://shopify/Collection/2",
      destinationSourceIds: ["gid://shopify/CollectionConditionsSource/5"],
      productIdByHandle: new Map(),
    });
    if ("error" in updated) throw new Error(updated.error);
    expect(updated.mutation).toBe("update");
    const updateSources = (updated.variables.collection as { sourcesToCreate: Array<{ source: { inclusion: { conditions: unknown[] } } }> }).sourcesToCreate;
    expect(updateSources[0].source.inclusion.conditions).toEqual(expected);
    expect(JSON.stringify(updated.variables)).not.toMatch(/"value":"/);
  });
});

describe("collections query shape", () => {
  it("reads 2026-10 condition fields (values, not value) and aliases relation per condition type", () => {
    const text = readFileSync(join(__dirname, "../app/shopify/fetch-catalog.server.ts"), "utf8");
    const start = text.indexOf("query StageSyncCollections");
    const query = text.slice(start, text.indexOf("`;", start));
    const fragment = (type: string) => {
      const at = query.indexOf(`... on ${type} {`);
      expect(at).toBeGreaterThan(-1);
      return query.slice(at, query.indexOf("}", at));
    };
    for (const type of [
      "CollectionSourceInclusionConditionProductTag",
      "CollectionSourceInclusionConditionProductTitle",
      "CollectionSourceInclusionConditionProductType",
      "CollectionSourceInclusionConditionProductVendor",
    ]) {
      const body = fragment(type);
      expect(body).toMatch(/\bvalues\b/);
      expect(body).toMatch(/\bmatchType\b/);
      expect(body).toMatch(/\w+Relation:\s*relation\b/);
    }
    const price = fragment("CollectionSourceInclusionConditionVariantPrice");
    expect(price).toMatch(/\bvalue\s*\{/);
    expect(price).toMatch(/\w+Relation:\s*relation\b/);
  });
});
