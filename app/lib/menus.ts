import { idKey, type MenuItemNode, type ResourceType } from "./types";

export interface MenuItemWrite {
  title: string;
  type: string;
  url?: string;
  resourceId?: string;
  tags: string[];
  items: MenuItemWrite[];
}

export const MENU_RESOURCE_TYPES = new Set(["PRODUCT", "COLLECTION", "PAGE", "BLOG", "ARTICLE", "METAOBJECT"]);
export const MENU_PLAIN_TYPES = new Set(["FRONTPAGE", "CATALOG", "COLLECTIONS", "SEARCH"]);

export function normalizeMenuUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed === "/") return "/";
  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.protocol}//${parsed.host}${pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return trimmed.replace(/\/+$/, "") || "/";
  }
}

export function resourceHandleFromMenuItem(item: { type: string; url: string | null }): string | null {
  if (!item.url) return null;
  const path = item.url.replace(/^shopify:\/\//, "/").replace(/^https?:\/\/[^/]+/i, "");
  const parts = path.split("?")[0]?.split("#")[0]?.split("/").filter(Boolean) ?? [];
  const type = item.type.toUpperCase();
  if (type === "PRODUCT" && parts[0] === "products") return parts[1] ?? null;
  if (type === "COLLECTION" && parts[0] === "collections") return parts[1] ?? null;
  if (type === "PAGE" && parts[0] === "pages") return parts[1] ?? null;
  if (type === "BLOG" && parts[0] === "blogs") return parts[1] ?? null;
  if (type === "ARTICLE" && parts[0] === "blogs" && parts[1] && parts[2]) return `${parts[1]}/${parts[2]}`;
  if (type === "METAOBJECT" && parts[0] === "metaobjects" && parts[1] && parts[2]) return `${parts[1]}/${parts[2]}`;
  return null;
}

export function remapMenuItems(items: MenuItemNode[], ids: Map<string, string>, depth = 1): MenuItemWrite[] {
  if (depth > 3) return [];
  const remapped: MenuItemWrite[] = [];
  for (const item of items) {
    const next = remapOne(item, ids);
    if (!next) continue;
    next.items = depth < 3 ? remapMenuItems(item.items, ids, depth + 1) : [];
    remapped.push(next);
  }
  return remapped;
}

function remapOne(item: MenuItemNode, ids: Map<string, string>): MenuItemWrite | null {
  const type = item.type.toUpperCase();
  const tags = item.tags ?? [];
  if (type === "HTTP") {
    return item.url ? { title: item.title, type: "HTTP", url: item.url, tags, items: [] } : null;
  }
  if (MENU_PLAIN_TYPES.has(type)) return { title: item.title, type, tags, items: [] };
  if (type === "SHOP_POLICY") {
    return item.url && /^https?:\/\//i.test(item.url) ? { title: item.title, type: "HTTP", url: item.url, tags, items: [] } : null;
  }
  if (MENU_RESOURCE_TYPES.has(type)) {
    const handle = item.resourceHandle;
    const resourceType = menuTypeToResource(type);
    const resourceId = handle && resourceType ? ids.get(idKey(resourceType, handle)) : undefined;
    if (resourceId) return { title: item.title, type, resourceId, tags, items: [] };
    const fallback = handle ? fallbackPath(type, handle) : null;
    if (fallback) return { title: item.title, type: "HTTP", url: fallback, tags, items: [] };
    return null;
  }
  if (item.url) return { title: item.title, type: "HTTP", url: item.url, tags, items: [] };
  return null;
}

function menuTypeToResource(type: string): ResourceType | null {
  switch (type) {
    case "PRODUCT":
      return "product";
    case "COLLECTION":
      return "collection";
    case "PAGE":
      return "page";
    case "BLOG":
      return "blog";
    case "ARTICLE":
      return "article";
    case "METAOBJECT":
      return "metaobject";
    default:
      return null;
  }
}

function fallbackPath(type: string, handle: string): string | null {
  switch (type) {
    case "PRODUCT":
      return `/products/${handle}`;
    case "COLLECTION":
      return `/collections/${handle}`;
    case "PAGE":
      return `/pages/${handle}`;
    case "BLOG":
      return `/blogs/${handle}`;
    case "ARTICLE": {
      const [blog, article] = handle.split("/");
      return blog && article ? `/blogs/${blog}/${article}` : null;
    }
    default:
      return null;
  }
}
