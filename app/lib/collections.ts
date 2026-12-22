import type { CollectionPayload, CollectionSourceModel } from "./types";

const SORT_ORDERS = new Set([
  "ALPHA_ASC",
  "ALPHA_DESC",
  "BEST_SELLING",
  "CREATED",
  "CREATED_DESC",
  "MANUAL",
  "PRICE_ASC",
  "PRICE_DESC",
]);

export function buildCollectionSources(
  sources: CollectionSourceModel[],
  productIdByHandle: Map<string, string>,
): { sources: unknown[] } | { error: string } {
  const missing = new Set<string>();
  const built = sources.map((source) => {
    const selections = source.productHandles.map((handle) => {
      const productId = productIdByHandle.get(handle);
      if (!productId) missing.add(handle);
      return productId ? { productId } : null;
    });
    return {
      source: {
        title: source.title || "StageSync",
        targetType: source.targetType,
        inclusion: {
          matchType: source.matchType,
          conditions: source.conditions.map(conditionInput),
          selections: selections.filter((selection): selection is { productId: string } => selection != null),
        },
      },
    };
  });
  if (missing.size) {
    return { error: `These products are not on the destination store yet: ${[...missing].join(", ")}` };
  }
  return { sources: built };
}

export function buildCollectionMutation(input: {
  payload: CollectionPayload;
  destinationId: string | null;
  destinationSourceIds: string[];
  productIdByHandle: Map<string, string>;
}): { mutation: "create" | "update"; variables: Record<string, unknown> } | { error: string } {
  if (input.payload.unsupportedCondition) {
    return {
      error: `Collection has a condition StageSync cannot copy safely (${input.payload.unsupportedCondition}). It was left unchanged.`,
    };
  }
  const sources = buildCollectionSources(input.payload.sources, input.productIdByHandle);
  if ("error" in sources) return sources;
  const shared: Record<string, unknown> = {
    title: input.payload.title,
    handle: input.payload.handle,
    descriptionHtml: input.payload.descriptionHtml,
  };
  if (input.payload.sortOrder && SORT_ORDERS.has(input.payload.sortOrder)) shared.sortOrder = input.payload.sortOrder;
  if (input.payload.templateSuffix) shared.templateSuffix = input.payload.templateSuffix;

  if (!input.destinationId) {
    return { mutation: "create", variables: { collection: { ...shared, sources: sources.sources } } };
  }
  return {
    mutation: "update",
    variables: {
      collection: {
        id: input.destinationId,
        ...shared,
        sourcesToDelete: input.destinationSourceIds,
        sourcesToCreate: sources.sources,
      },
    },
  };
}

function conditionInput(condition: CollectionSourceModel["conditions"][number]): Record<string, unknown> {
  switch (condition.kind) {
    case "product_tag":
      return {
        productTag: {
          relation: condition.relation,
          values: condition.values ?? [],
          matchType: condition.matchType ?? "ANY",
        },
      };
    case "product_title":
    case "product_type":
    case "product_vendor": {
      // 2026-10 inputs take `values: [String!]!` and a required `matchType`.
      const values = condition.values ?? (condition.value != null ? [condition.value] : []);
      const key = condition.kind === "product_title" ? "productTitle" : condition.kind === "product_type" ? "productType" : "productVendor";
      return {
        [key]: {
          relation: condition.relation,
          values,
          matchType: condition.matchType === "ALL" ? "ALL" : "ANY",
        },
      };
    }
    case "variant_price":
      return {
        variantPrice: {
          relation: condition.relation,
          value: { amount: condition.amount ?? "0", currencyCode: condition.currencyCode ?? "USD" },
        },
      };
    default:
      return {};
  }
}
