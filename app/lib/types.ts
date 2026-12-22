export const SYNC_DEPENDENCY_ORDER = [
  "metaobject_definition",
  "metaobject",
  "product",
  "collection",
  "page",
  "blog",
  "article",
  "menu",
  "redirect",
] as const;

export type ResourceType = (typeof SYNC_DEPENDENCY_ORDER)[number];

export const PLAN_TIERS = ["FREE", "PRO", "AGENCY"] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];

export interface FieldRules {
  skipPrice: boolean;
  skipInventory: boolean;
}

export interface ResourceConfig {
  products: boolean;
  collections: boolean;
  menus: boolean;
  pages: boolean;
  blogs: boolean;
  metaobjects: boolean;
  redirects: boolean;
  skipPrice: boolean;
  skipInventory: boolean;
}

export const DEFAULT_RESOURCE_CONFIG: ResourceConfig = {
  products: true,
  collections: true,
  menus: true,
  pages: true,
  blogs: true,
  metaobjects: true,
  redirects: true,
  skipPrice: false,
  skipInventory: false,
};

export interface SyncRecord {
  type: ResourceType;
  matchKey: string;
  title: string;
  shopifyId: string | null;
  skuKeys: string[];
  payload: unknown;
}

export interface FingerprintedRecord extends SyncRecord {
  fingerprint: string;
}

export type DiffAction = "create" | "update" | "unchanged";
export type MatchReason = "handle" | "sku" | "path" | "type" | "none";

export interface DiffEntry {
  type: ResourceType;
  title: string;
  action: DiffAction;
  matchedBy: MatchReason;
  sourceMatchKey: string;
  destMatchKey: string | null;
}

export interface ProductVariantPayload {
  sku: string;
  title: string;
  barcode: string | null;
  price: string;
  compareAtPrice: string | null;
  selectedOptions: Array<{ name: string; value: string }>;
  inventoryQuantity: number | null;
}

export interface ProductPayload {
  handle: string;
  title: string;
  descriptionHtml: string;
  vendor: string;
  productType: string;
  tags: string[];
  status: string;
  options: Array<{ name: string; values: string[] }>;
  variants: ProductVariantPayload[];
  metafields: Array<{ namespace: string; key: string; type: string; value: string }>;
  media: Array<{ url: string; alt: string | null; contentType: "IMAGE" | "VIDEO" | "EXTERNAL_VIDEO" }>;
  seo: { title: string | null; description: string | null };
}

export interface CollectionCondition {
  kind: "product_tag" | "product_title" | "product_type" | "product_vendor" | "variant_price";
  relation: string;
  matchType?: string;
  values?: string[];
  value?: string;
  amount?: string;
  currencyCode?: string;
}

export interface CollectionSourceModel {
  title: string;
  targetType: "PRODUCTS" | "VARIANTS";
  matchType: "ANY" | "ALL";
  conditions: CollectionCondition[];
  productHandles: string[];
}

export interface CollectionPayload {
  handle: string;
  title: string;
  descriptionHtml: string;
  sortOrder: string | null;
  templateSuffix: string | null;
  sourceIds: string[];
  sources: CollectionSourceModel[];
  unsupportedCondition: string | null;
  productHandles: string[];
}

export interface PagePayload {
  handle: string;
  title: string;
  body: string;
  isPublished: boolean;
  templateSuffix: string | null;
}

export interface BlogPayload {
  handle: string;
  title: string;
  commentPolicy: string | null;
  templateSuffix: string | null;
}

export interface ArticlePayload {
  blogHandle: string;
  handle: string;
  title: string;
  body: string;
  summary: string;
  author: string;
  tags: string[];
  isPublished: boolean;
  imageUrl: string | null;
  imageAlt: string | null;
  templateSuffix: string | null;
}

export interface MenuItemNode {
  title: string;
  type: string;
  url: string | null;
  resourceHandle: string | null;
  tags: string[];
  items: MenuItemNode[];
}

export interface MenuPayload {
  handle: string;
  title: string;
  items: MenuItemNode[];
}

export interface RedirectPayload {
  path: string;
  target: string;
}

export interface MetaobjectFieldDefinition {
  key: string;
  name: string;
  type: string;
  required: boolean;
  description: string | null;
}

export interface MetaobjectDefinitionPayload {
  type: string;
  name: string;
  description: string | null;
  displayNameKey: string | null;
  fields: MetaobjectFieldDefinition[];
}

export type ReferenceKind = "product" | "collection" | "page" | "blog" | "article" | "metaobject";

export interface MetaobjectFieldPayload {
  key: string;
  value: string;
  type: string;
  reference: { kind: ReferenceKind; handle: string } | null;
}

export interface MetaobjectPayload {
  type: string;
  handle: string;
  fields: MetaobjectFieldPayload[];
}

export interface RunSummary {
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
  billable: number;
  cap: number | null;
  blocked: boolean;
  warning: string | null;
  message: string | null;
}

export function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${String(value)}`);
}

export function idKey(type: ResourceType, matchKey: string): string {
  return `${type}:${matchKey}`;
}
