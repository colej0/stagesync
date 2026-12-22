import { MENU_PLAIN_TYPES, MENU_RESOURCE_TYPES, normalizeMenuUrl } from "./menus";
import { stableStringify } from "./stable";
import type {
  CollectionPayload,
  DiffEntry,
  FieldRules,
  FingerprintedRecord,
  MatchReason,
  MenuItemNode,
  MenuPayload,
  ProductPayload,
  ResourceType,
  SyncRecord,
} from "./types";

const EMPTY_RULES: FieldRules = { skipPrice: false, skipInventory: false };

export function projectForDiff(record: SyncRecord, rules: FieldRules = EMPTY_RULES): unknown {
  if (record.type === "product") return projectProduct(record.payload, rules);
  if (record.type === "collection") return projectCollection(record.payload);
  if (record.type === "menu") return projectMenu(record.payload);
  return record.payload;
}

export function withFingerprint(record: SyncRecord, rules: FieldRules = EMPTY_RULES): FingerprintedRecord {
  return { ...record, fingerprint: stableStringify(projectForDiff(record, rules)) };
}

export function diffRecords(source: SyncRecord[], destination: SyncRecord[], rules: FieldRules = EMPTY_RULES): DiffEntry[] {
  const types = new Set<ResourceType>([...source.map((record) => record.type), ...destination.map((record) => record.type)]);
  const entries: DiffEntry[] = [];
  for (const type of types) {
    entries.push(
      ...diffType(
        source.filter((record) => record.type === type).map((record) => withFingerprint(record, rules)),
        destination.filter((record) => record.type === type).map((record) => withFingerprint(record, rules)),
        type,
      ),
    );
  }
  return entries;
}

function diffType(source: FingerprintedRecord[], destination: FingerprintedRecord[], type: ResourceType): DiffEntry[] {
  const destByKey = new Map<string, FingerprintedRecord>();
  const destBySku = new Map<string, FingerprintedRecord[]>();
  for (const record of destination) {
    if (!destByKey.has(record.matchKey)) destByKey.set(record.matchKey, record);
    for (const sku of record.skuKeys) {
      if (!sku) continue;
      const list = destBySku.get(sku) ?? [];
      list.push(record);
      destBySku.set(sku, list);
    }
  }

  const usedDest = new Set<string>();
  const seenSource = new Set<string>();
  const entries: DiffEntry[] = [];

  for (const record of source) {
    if (seenSource.has(record.matchKey)) continue;
    seenSource.add(record.matchKey);

    const byKey = destByKey.get(record.matchKey);
    if (byKey && !usedDest.has(byKey.matchKey)) {
      usedDest.add(byKey.matchKey);
      entries.push(entryFor(record, byKey, reasonFor(type)));
      continue;
    }

    let skuMatch: FingerprintedRecord | undefined;
    if (type === "product") {
      for (const sku of record.skuKeys) {
        if (!sku) continue;
        skuMatch = (destBySku.get(sku) ?? []).find((candidate) => !usedDest.has(candidate.matchKey));
        if (skuMatch) break;
      }
    }
    if (skuMatch) {
      usedDest.add(skuMatch.matchKey);
      entries.push(entryFor(record, skuMatch, "sku"));
      continue;
    }

    entries.push({
      type,
      title: record.title,
      action: "create",
      matchedBy: "none",
      sourceMatchKey: record.matchKey,
      destMatchKey: null,
    });
  }

  return entries;
}

function entryFor(source: FingerprintedRecord, destination: FingerprintedRecord, matchedBy: MatchReason): DiffEntry {
  return {
    type: source.type,
    title: source.title,
    action: source.fingerprint === destination.fingerprint ? "unchanged" : "update",
    matchedBy,
    sourceMatchKey: source.matchKey,
    destMatchKey: destination.matchKey,
  };
}

function reasonFor(type: ResourceType): MatchReason {
  if (type === "redirect") return "path";
  if (type === "metaobject_definition") return "type";
  return "handle";
}

function projectProduct(payload: unknown, rules: FieldRules): unknown {
  const product = payload as ProductPayload;
  if (!product || !Array.isArray(product.variants)) return payload;
  return {
    handle: product.handle,
    title: product.title,
    descriptionHtml: product.descriptionHtml,
    vendor: product.vendor,
    productType: product.productType,
    status: product.status,
    tags: [...(product.tags ?? [])].sort(),
    options: product.options ?? [],
    seo: product.seo ?? null,
    metafields: [...(product.metafields ?? [])]
      .map((field) => ({
        namespace: field.namespace,
        key: field.key,
        type: field.type,
        value: field.value,
      }))
      .sort((left, right) => `${left.namespace}.${left.key}`.localeCompare(`${right.namespace}.${right.key}`)),
    media: [...(product.media ?? [])]
      .map((file) => ({ url: file.url, alt: file.alt, contentType: file.contentType }))
      .sort((left, right) => left.url.localeCompare(right.url)),
    variants: product.variants.map((variant) => {
      const projected: Record<string, unknown> = {
        sku: variant.sku,
        title: variant.title,
        barcode: variant.barcode,
        selectedOptions: variant.selectedOptions,
      };
      if (!rules.skipPrice) {
        projected.price = variant.price;
        projected.compareAtPrice = variant.compareAtPrice;
      }
      if (!rules.skipInventory) projected.inventoryQuantity = variant.inventoryQuantity;
      return projected;
    }),
  };
}

function projectCollection(payload: unknown): unknown {
  const collection = payload as CollectionPayload;
  if (!collection || !Array.isArray(collection.sources)) return payload;
  const smart = collection.sources.some((source) => source.conditions.length > 0);
  return {
    title: collection.title,
    descriptionHtml: collection.descriptionHtml,
    sortOrder: collection.sortOrder,
    templateSuffix: collection.templateSuffix,
    unsupportedCondition: collection.unsupportedCondition,
    sources: collection.sources.map((source) => ({
      title: source.title,
      targetType: source.targetType,
      matchType: source.matchType,
      conditions: source.conditions,
      productHandles: source.productHandles,
    })),
    manualProductHandles: smart ? [] : collection.productHandles,
  };
}

function projectMenu(payload: unknown): unknown {
  const menu = payload as MenuPayload;
  if (!menu || !Array.isArray(menu.items)) return payload;
  return {
    handle: menu.handle,
    title: menu.title,
    items: projectMenuItems(menu.items, 1),
  };
}

function projectMenuItems(items: MenuItemNode[], depth: number): unknown[] {
  if (depth > 3) return [];
  const projected: unknown[] = [];
  for (const item of items) {
    const type = (item.type || "HTTP").toUpperCase();
    const tags = [...(item.tags ?? [])].sort();
    const children = depth < 3 ? projectMenuItems(item.items ?? [], depth + 1) : [];
    if (MENU_PLAIN_TYPES.has(type)) {
      projected.push({ title: item.title, type, tags, items: children });
      continue;
    }
    if (MENU_RESOURCE_TYPES.has(type) && item.resourceHandle) {
      projected.push({ title: item.title, type, resourceHandle: item.resourceHandle, tags, items: children });
      continue;
    }
    if (type === "SHOP_POLICY") {
      if (item.url && /^https?:\/\//i.test(item.url)) {
        projected.push({ title: item.title, type: "HTTP", url: normalizeMenuUrl(item.url), tags, items: children });
      }
      continue;
    }
    const url = normalizeMenuUrl(item.url);
    if (url) {
      projected.push({ title: item.title, type: "HTTP", url, tags, items: children });
    }
  }
  return projected;
}
