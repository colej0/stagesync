import type { FieldRules, ProductPayload, ProductVariantPayload } from "./types";

export interface ProductSetVariables {
  identifier?: { handle: string } | { id: string };
  synchronous: true;
  input: Record<string, unknown>;
  skippedMetafields: string[];
}

export function buildProductSetVariables(input: {
  source: ProductPayload;
  destination: ProductPayload | null;
  destinationId: string | null;
  rules: FieldRules;
  action: "create" | "update";
  locationId: string | null;
}): ProductSetVariables {
  const destinationVariants = new Map<string, ProductVariantPayload>();
  for (const variant of input.destination?.variants ?? []) {
    if (variant.sku) destinationVariants.set(variant.sku, variant);
  }
  const metafields = partitionMetafields(input.source.metafields);
  const options = input.source.options.length
    ? input.source.options
    : [{ name: "Title", values: ["Default Title"] }];

  const productInput: Record<string, unknown> = {
    title: input.source.title,
    handle: input.source.handle,
    descriptionHtml: input.source.descriptionHtml,
    vendor: input.source.vendor,
    productType: input.source.productType,
    tags: input.source.tags,
    status: input.source.status,
    redirectNewHandle: false,
    productOptions: options.map((option) => ({
      name: option.name,
      values: option.values.map((value) => ({ name: value })),
    })),
    variants: input.source.variants.map((variant) =>
      buildVariant(variant, {
        rules: input.rules,
        destination: variant.sku ? destinationVariants.get(variant.sku) ?? null : null,
        locationId: input.locationId,
        fallbackOptions: options,
      }),
    ),
  };

  if (metafields.safe.length) productInput.metafields = metafields.safe;
  if (input.source.seo.title || input.source.seo.description) {
    productInput.seo = {
      title: input.source.seo.title,
      description: input.source.seo.description,
    };
  }
  if (input.action === "create") {
    const files = input.source.media
      .filter((file) => file.url.startsWith("https://"))
      .map((file) => ({
        originalSource: file.url,
        alt: file.alt,
        contentType: file.contentType,
      }));
    if (files.length) productInput.files = files;
  }

  const identifier = input.destinationId
    ? { id: input.destinationId }
    : { handle: input.destination?.handle ?? input.source.handle };

  return {
    identifier,
    synchronous: true,
    input: productInput,
    skippedMetafields: metafields.skipped,
  };
}

export function partitionMetafields(
  metafields: ProductPayload["metafields"],
): { safe: ProductPayload["metafields"]; skipped: string[] } {
  const safe: ProductPayload["metafields"] = [];
  const skipped: string[] = [];
  for (const field of metafields) {
    const reference = field.type.toLowerCase().includes("reference");
    const reserved = field.namespace.toLowerCase().startsWith("shopify");
    if (reference || reserved) {
      skipped.push(`${field.namespace}.${field.key}`);
      continue;
    }
    safe.push(field);
  }
  return { safe, skipped };
}

function buildVariant(
  variant: ProductVariantPayload,
  context: {
    rules: FieldRules;
    destination: ProductVariantPayload | null;
    locationId: string | null;
    fallbackOptions: Array<{ name: string; values: string[] }>;
  },
): Record<string, unknown> {
  const price = context.rules.skipPrice && context.destination ? context.destination.price : variant.price;
  const compareAtPrice =
    context.rules.skipPrice && context.destination ? context.destination.compareAtPrice : variant.compareAtPrice;
  const selected = variant.selectedOptions.length
    ? variant.selectedOptions
    : [{ name: context.fallbackOptions[0]?.name ?? "Title", value: context.fallbackOptions[0]?.values[0] ?? "Default Title" }];
  const next: Record<string, unknown> = {
    sku: variant.sku || undefined,
    price,
    optionValues: selected.map((option) => ({ optionName: option.name, name: option.value })),
  };
  if (compareAtPrice) next.compareAtPrice = compareAtPrice;
  if (variant.barcode) next.barcodes = [{ value: variant.barcode }];
  if (!context.rules.skipInventory && context.locationId && variant.inventoryQuantity != null) {
    next.inventoryQuantities = [
      { locationId: context.locationId, name: "available", quantity: variant.inventoryQuantity },
    ];
  }
  return next;
}
