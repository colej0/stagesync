import type { ProductPayload, SyncRecord } from "../app/lib/types";

export function record(type: SyncRecord["type"], matchKey: string, payload: unknown = { title: matchKey }, skuKeys: string[] = []): SyncRecord {
  return {
    type,
    matchKey,
    title: typeof payload === "object" && payload && "title" in payload && typeof payload.title === "string" ? payload.title : matchKey,
    shopifyId: `gid://shopify/${type}/${matchKey}`,
    skuKeys,
    payload,
  };
}

export function productPayload(handle: string, patch: Partial<ProductPayload> = {}): ProductPayload {
  return {
    handle,
    title: handle,
    descriptionHtml: "<p>copy</p>",
    vendor: "Stage",
    productType: "Widget",
    tags: ["b", "a"],
    status: "ACTIVE",
    options: [{ name: "Title", values: ["Default Title"] }],
    variants: [
      {
        sku: `${handle}-sku`,
        title: "Default Title",
        barcode: null,
        price: "10.00",
        compareAtPrice: null,
        selectedOptions: [{ name: "Title", value: "Default Title" }],
        inventoryQuantity: 4,
      },
    ],
    metafields: [],
    media: [],
    seo: { title: null, description: null },
    ...patch,
  };
}

export function product(handle: string, patch: Partial<ProductPayload> = {}): SyncRecord {
  const payload = productPayload(handle, patch);
  return record("product", handle, payload, payload.variants.map((variant) => variant.sku).filter(Boolean));
}
