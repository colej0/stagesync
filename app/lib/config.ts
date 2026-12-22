import { featuresFor } from "./plans";
import {
  DEFAULT_RESOURCE_CONFIG,
  SYNC_DEPENDENCY_ORDER,
  type FieldRules,
  type PlanTier,
  type ResourceConfig,
  type ResourceType,
} from "./types";

const CONFIG_KEYS = [
  "products",
  "collections",
  "menus",
  "pages",
  "blogs",
  "metaobjects",
  "redirects",
  "skipPrice",
  "skipInventory",
] as const;

export function parseResourceConfig(input: unknown): ResourceConfig | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const config: ResourceConfig = { ...DEFAULT_RESOURCE_CONFIG };
  for (const key of CONFIG_KEYS) {
    if (typeof record[key] !== "boolean") return null;
    config[key] = record[key];
  }
  return config;
}

export function configFromForm(form: FormData): ResourceConfig {
  const read = (name: string) => form.getAll(name).includes("on") || form.get(name) === "true";
  return {
    products: read("products"),
    collections: read("collections"),
    menus: read("menus"),
    pages: read("pages"),
    blogs: read("blogs"),
    metaobjects: read("metaobjects"),
    redirects: read("redirects"),
    skipPrice: read("skipPrice"),
    skipInventory: read("skipInventory"),
  };
}

export function enabledResourceTypes(config: ResourceConfig): ResourceType[] {
  const enabled = new Set<ResourceType>();
  if (config.metaobjects) {
    enabled.add("metaobject_definition");
    enabled.add("metaobject");
  }
  if (config.products) enabled.add("product");
  if (config.collections) enabled.add("collection");
  if (config.pages) enabled.add("page");
  if (config.blogs) {
    enabled.add("blog");
    enabled.add("article");
  }
  if (config.menus) enabled.add("menu");
  if (config.redirects) enabled.add("redirect");
  return SYNC_DEPENDENCY_ORDER.filter((type) => enabled.has(type));
}

export function resolveFieldRules(
  config: ResourceConfig,
  plan: PlanTier,
): { rules: FieldRules; rejected: string | null } {
  const wantsExclusion = config.skipPrice || config.skipInventory;
  if (wantsExclusion && !featuresFor(plan).exclusions) {
    return {
      rules: { skipPrice: false, skipInventory: false },
      rejected: "Skip Price and Skip Inventory are included with Pro and Agency.",
    };
  }
  return {
    rules: { skipPrice: config.skipPrice, skipInventory: config.skipInventory },
    rejected: null,
  };
}

export function parseScheduleHour(input: unknown): number | null {
  const value = typeof input === "string" ? input.trim() : input;
  const hour = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  return hour;
}
