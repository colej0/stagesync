import { resourceHandleFromMenuItem } from "./menus";
import type {
  ArticlePayload,
  BlogPayload,
  CollectionCondition,
  CollectionPayload,
  CollectionSourceModel,
  MenuItemNode,
  MenuPayload,
  MetaobjectDefinitionPayload,
  MetaobjectFieldPayload,
  MetaobjectPayload,
  PagePayload,
  ProductPayload,
  RedirectPayload,
  ReferenceKind,
  SyncRecord,
} from "./types";

type Node = Record<string, unknown>;

export function normalizeProduct(node: Node): SyncRecord | null {
  const handle = text(node.handle);
  if (!handle) return null;
  const variants = nodes(node.variants).map((variant) => ({
    sku: text(variant.sku),
    title: text(variant.title) || "Default Title",
    barcode: text(variant.barcode) || null,
    price: text(variant.price) || "0.00",
    compareAtPrice: text(variant.compareAtPrice) || null,
    selectedOptions: nodes(variant.selectedOptions).map((option) => ({
      name: text(option.name) || "Title",
      value: text(option.value) || "Default Title",
    })),
    inventoryQuantity: typeof variant.inventoryQuantity === "number" ? variant.inventoryQuantity : null,
  }));
  const payload: ProductPayload = {
    handle,
    title: text(node.title) || handle,
    descriptionHtml: text(node.descriptionHtml),
    vendor: text(node.vendor),
    productType: text(node.productType),
    tags: Array.isArray(node.tags) ? node.tags.filter((tag): tag is string => typeof tag === "string") : [],
    status: text(node.status) || "ACTIVE",
    options: nodes(node.options).map((option) => ({
      name: text(option.name) || "Title",
      values: Array.isArray(option.values) ? option.values.filter((value): value is string => typeof value === "string") : [],
    })),
    variants,
    metafields: nodes(node.metafields)
      .map((field) => ({
        namespace: text(field.namespace),
        key: text(field.key),
        type: text(field.type),
        value: text(field.value),
      }))
      .filter((field) => field.namespace && field.key),
    media: nodes(node.media)
      .map((media) => {
        const image = record(media.image);
        const url = text(image?.url) || text(media.url);
        if (!url) return null;
        const contentType = text(media.mediaContentType).toUpperCase();
        return {
          url,
          alt: text(media.alt) || text(image?.altText) || null,
          contentType: contentType === "VIDEO" ? "VIDEO" : contentType === "EXTERNAL_VIDEO" ? "EXTERNAL_VIDEO" : "IMAGE",
        } as const;
      })
      .filter((file): file is ProductPayload["media"][number] => file != null),
    seo: {
      title: text(record(node.seo)?.title) || null,
      description: text(record(node.seo)?.description) || null,
    },
  };
  return {
    type: "product",
    matchKey: handle,
    title: payload.title,
    shopifyId: text(node.id) || null,
    skuKeys: [...new Set(variants.map((variant) => variant.sku).filter(Boolean))],
    payload,
  };
}

export function normalizeCollection(node: Node): SyncRecord | null {
  const handle = text(node.handle);
  if (!handle) return null;
  const sources: CollectionSourceModel[] = [];
  const sourceIds: string[] = [];
  let unsupported: string | null = null;
  for (const source of array(node.sources)) {
    const id = text(source.id);
    if (id) sourceIds.push(id);
    const typename = text(source.__typename);
    if (typename && typename !== "CollectionConditionsSource") {
      unsupported = typename;
      continue;
    }
    const inclusion = record(source.inclusion) ?? {};
    const conditions: CollectionCondition[] = [];
    let selectionPageTruncated = false;
    for (const condition of array(inclusion.conditions)) {
      const parsed = normalizeCondition(condition);
      if (!parsed) {
        unsupported = text(condition.__typename) || "unknown condition";
        continue;
      }
      conditions.push(parsed);
    }
    const selectionConnection = record(inclusion.selections);
    if (record(selectionConnection?.pageInfo)?.hasNextPage === true) selectionPageTruncated = true;
    const productHandles = nodes(inclusion.selections)
      .map((selection) => text(record(selection.product)?.handle))
      .filter(Boolean);
    if (selectionPageTruncated) unsupported = "selection page limit";
    sources.push({
      title: text(source.title) || "Source",
      targetType: text(source.targetType) === "VARIANTS" ? "VARIANTS" : "PRODUCTS",
      matchType: text(inclusion.matchType) === "ALL" ? "ALL" : "ANY",
      conditions,
      productHandles,
    });
  }
  const memberHandles = nodes(node.products)
    .map((product) => text(product.handle))
    .filter(Boolean);
  if (!sources.length) {
    sources.push({
      title: "Manual",
      targetType: "PRODUCTS",
      matchType: "ANY",
      conditions: [],
      productHandles: memberHandles,
    });
  }
  const payload: CollectionPayload = {
    handle,
    title: text(node.title) || handle,
    descriptionHtml: text(node.descriptionHtml),
    sortOrder: text(node.sortOrder) || null,
    templateSuffix: text(node.templateSuffix) || null,
    sourceIds,
    sources,
    unsupportedCondition: unsupported,
    productHandles: memberHandles.length ? memberHandles : sources.flatMap((source) => source.productHandles),
  };
  return {
    type: "collection",
    matchKey: handle,
    title: payload.title,
    shopifyId: text(node.id) || null,
    skuKeys: [],
    payload,
  };
}

export function normalizePage(node: Node): SyncRecord | null {
  const handle = text(node.handle);
  if (!handle) return null;
  const payload: PagePayload = {
    handle,
    title: text(node.title) || handle,
    body: text(node.body),
    isPublished: node.isPublished !== false,
    templateSuffix: text(node.templateSuffix) || null,
  };
  return recordOf("page", handle, payload.title, text(node.id), payload);
}

export function normalizeBlog(node: Node): SyncRecord | null {
  const handle = text(node.handle);
  if (!handle) return null;
  const payload: BlogPayload = {
    handle,
    title: text(node.title) || handle,
    commentPolicy: text(node.commentPolicy) || null,
    templateSuffix: text(node.templateSuffix) || null,
  };
  return recordOf("blog", handle, payload.title, text(node.id), payload);
}

export function normalizeArticle(node: Node, blogHandle: string): SyncRecord | null {
  const handle = text(node.handle);
  if (!handle || !blogHandle) return null;
  const author = record(node.author);
  const image = record(node.image);
  const payload: ArticlePayload = {
    blogHandle,
    handle,
    title: text(node.title) || handle,
    body: text(node.body),
    summary: text(node.summary),
    author: text(author?.name) || "StageSync",
    tags: Array.isArray(node.tags) ? node.tags.filter((tag): tag is string => typeof tag === "string") : [],
    isPublished: node.isPublished !== false,
    imageUrl: text(image?.url) || null,
    imageAlt: text(image?.altText) || null,
    templateSuffix: text(node.templateSuffix) || null,
  };
  return recordOf("article", `${blogHandle}/${handle}`, payload.title, text(node.id), payload);
}

export function normalizeMenu(node: Node): SyncRecord | null {
  const handle = text(node.handle);
  if (!handle) return null;
  const payload: MenuPayload = {
    handle,
    title: text(node.title) || handle,
    items: array(node.items).map(normalizeMenuItem),
  };
  return recordOf("menu", handle, payload.title, text(node.id), payload);
}

export function normalizeRedirect(node: Node): SyncRecord | null {
  const path = text(node.path);
  if (!path) return null;
  const payload: RedirectPayload = { path, target: text(node.target) };
  return recordOf("redirect", path, path, text(node.id), payload);
}

export function normalizeDefinition(node: Node): SyncRecord | null {
  const type = text(node.type);
  if (!type) return null;
  const payload: MetaobjectDefinitionPayload = {
    type,
    name: text(node.name) || type,
    description: text(node.description) || null,
    displayNameKey: text(node.displayNameKey) || null,
    fields: array(node.fieldDefinitions).map((field) => ({
      key: text(field.key),
      name: text(field.name) || text(field.key),
      type: text(record(field.type)?.name) || text(field.type),
      required: field.required === true,
      description: text(field.description) || null,
    })).filter((field) => field.key && field.type),
  };
  return recordOf("metaobject_definition", type, payload.name, text(node.id), payload);
}

export function normalizeMetaobject(node: Node): SyncRecord | null {
  const handle = text(node.handle);
  const type = text(node.type);
  if (!handle || !type) return null;
  const fields: MetaobjectFieldPayload[] = array(node.fields).map((field) => {
    const reference = normalizeReference(record(field.reference));
    return {
      key: text(field.key),
      value: text(field.value),
      type: text(field.type),
      reference,
    };
  }).filter((field) => field.key);
  const payload: MetaobjectPayload = { type, handle, fields };
  return recordOf("metaobject", `${type}/${handle}`, handle, text(node.id), payload);
}

function normalizeMenuItem(node: Node): MenuItemNode {
  const type = text(node.type) || "HTTP";
  const url = text(node.url) || null;
  return {
    title: text(node.title) || "Link",
    type,
    url,
    resourceHandle: text(node.resourceHandle) || resourceHandleFromMenuItem({ type, url }),
    tags: Array.isArray(node.tags) ? node.tags.filter((tag): tag is string => typeof tag === "string") : [],
    items: array(node.items).map(normalizeMenuItem),
  };
}

const CONDITION_RELATION_ALIAS: Record<string, string> = {
  CollectionSourceInclusionConditionProductTag: "tagRelation",
  CollectionSourceInclusionConditionProductTitle: "titleRelation",
  CollectionSourceInclusionConditionProductType: "typeRelation",
  CollectionSourceInclusionConditionProductVendor: "vendorRelation",
  CollectionSourceInclusionConditionVariantPrice: "priceRelation",
};

function normalizeCondition(node: Node): CollectionCondition | null {
  const typename = text(node.__typename);
  // The collections query aliases `relation` per condition type (aliased name), but accept plain `relation` too.
  const alias = CONDITION_RELATION_ALIAS[typename];
  const relation = text(alias ? node[alias] : undefined) || text(node.relation);
  const values = Array.isArray(node.values) ? node.values.filter((value): value is string => typeof value === "string") : [];
  if (typename === "CollectionSourceInclusionConditionProductTag") {
    return { kind: "product_tag", relation, matchType: text(node.matchType) || "ANY", values };
  }
  if (
    typename === "CollectionSourceInclusionConditionProductTitle" ||
    typename === "CollectionSourceInclusionConditionProductType" ||
    typename === "CollectionSourceInclusionConditionProductVendor"
  ) {
    const kind =
      typename === "CollectionSourceInclusionConditionProductTitle"
        ? "product_title"
        : typename === "CollectionSourceInclusionConditionProductType"
          ? "product_type"
          : "product_vendor";
    // 2026-10: these conditions expose `values: [String!]!` (not `value`) plus `matchType`.
    return { kind, relation, matchType: text(node.matchType) || "ANY", values };
  }
  if (typename === "CollectionSourceInclusionConditionVariantPrice") {
    const value = record(node.value);
    return {
      kind: "variant_price",
      relation,
      amount: text(value?.amount) || "0",
      currencyCode: text(value?.currencyCode) || "USD",
    };
  }
  return null;
}

function normalizeReference(node: Node | null): MetaobjectFieldPayload["reference"] {
  if (!node) return null;
  const typename = text(node.__typename);
  const handle = text(node.handle);
  if (!handle) return null;
  const kind = referenceKind(typename);
  if (!kind) return null;
  if (kind === "article") {
    const blog = text(record(node.blog)?.handle);
    return blog ? { kind, handle: `${blog}/${handle}` } : null;
  }
  if (kind === "metaobject") {
    const type = text(node.type);
    return type ? { kind, handle: `${type}/${handle}` } : null;
  }
  return { kind, handle };
}

function referenceKind(typename: string): ReferenceKind | null {
  switch (typename) {
    case "Product":
      return "product";
    case "Collection":
      return "collection";
    case "Page":
      return "page";
    case "Blog":
      return "blog";
    case "Article":
      return "article";
    case "Metaobject":
      return "metaobject";
    default:
      return null;
  }
}

function recordOf(type: SyncRecord["type"], matchKey: string, title: string, id: string, payload: unknown): SyncRecord {
  return { type, matchKey, title, shopifyId: id || null, skuKeys: [], payload };
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function record(value: unknown): Node | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Node) : null;
}

function array(value: unknown): Node[] {
  return Array.isArray(value) ? value.filter((entry): entry is Node => Boolean(entry) && typeof entry === "object") : [];
}

function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return array(value);
  const connection = record(value);
  return connection ? array(connection.nodes) : [];
}
