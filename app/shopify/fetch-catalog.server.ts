import {
  normalizeArticle,
  normalizeBlog,
  normalizeCollection,
  normalizeDefinition,
  normalizeMenu,
  normalizeMetaobject,
  normalizePage,
  normalizeProduct,
  normalizeRedirect,
} from "../lib/normalize";
import { graphqlError, type AdminGraphql } from "../lib/throttle";
import type { SyncRecord } from "../lib/types";
import { throttledAdmin } from "./graphql.server";

type Node = Record<string, unknown>;

const PRODUCTS = `#graphql
  query StageSyncProducts($cursor: String) {
    products(first: 20, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id handle title descriptionHtml vendor productType tags status
        seo { title description }
        options { name values }
        media(first: 10) {
          nodes {
            alt
            mediaContentType
            ... on MediaImage { image { url altText } }
          }
        }
        variants(first: 100) {
          nodes { id sku title price compareAtPrice barcode inventoryQuantity selectedOptions { name value } }
        }
        metafields(first: 30) { nodes { namespace key type value } }
      }
    }
  }
`;

const COLLECTIONS = `#graphql
  query StageSyncCollections($cursor: String) {
    collections(first: 40, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id handle title descriptionHtml sortOrder templateSuffix
        products(first: 100) { nodes { handle } }
        sources {
          __typename
          id
          title
          ... on CollectionConditionsSource {
            targetType
            inclusion {
              matchType
              conditions {
                __typename
                # relation is a different enum on each condition type, so alias it to avoid
                # GraphQL field-conflict errors when the fragments are merged.
                ... on CollectionSourceInclusionConditionProductTag { tagRelation: relation values matchType }
                ... on CollectionSourceInclusionConditionProductTitle { titleRelation: relation values matchType }
                ... on CollectionSourceInclusionConditionProductType { typeRelation: relation values matchType }
                ... on CollectionSourceInclusionConditionProductVendor { vendorRelation: relation values matchType }
                ... on CollectionSourceInclusionConditionVariantPrice { priceRelation: relation value { amount currencyCode } }
              }
              selections(first: 100) {
                pageInfo { hasNextPage }
                nodes { product { handle } }
              }
            }
          }
          ... on CollectionSubCollectionsSource { collections { id handle } }
        }
      }
    }
  }
`;

const PAGES = `#graphql
  query StageSyncPages($cursor: String) {
    pages(first: 50, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes { id handle title body isPublished templateSuffix }
    }
  }
`;

const BLOGS = `#graphql
  query StageSyncBlogs($cursor: String) {
    blogs(first: 40, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes { id handle title commentPolicy templateSuffix }
    }
  }
`;

const ARTICLES = `#graphql
  query StageSyncArticles($id: ID!, $cursor: String) {
    blog(id: $id) {
      handle
      articles(first: 50, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { id handle title body summary tags isPublished templateSuffix author { name } image { url altText } }
      }
    }
  }
`;

const MENUS = `#graphql
  query StageSyncMenus($cursor: String) {
    menus(first: 40, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id handle title
        items {
          title type url resourceId tags
          items {
            title type url resourceId tags
            items { title type url resourceId tags }
          }
        }
      }
    }
  }
`;

const REDIRECTS = `#graphql
  query StageSyncRedirects($cursor: String) {
    urlRedirects(first: 100, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes { id path target }
    }
  }
`;

const DEFINITIONS = `#graphql
  query StageSyncDefinitions($cursor: String) {
    metaobjectDefinitions(first: 50, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id type name description displayNameKey
        fieldDefinitions { key name required description type { name } }
      }
    }
  }
`;

export const METAOBJECTS = `#graphql
  query StageSyncMetaobjects($type: String!, $cursor: String) {
    metaobjects(type: $type, first: 50, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id handle type
        fields {
          key value type
          reference {
            __typename
            ... on Product { handle }
            ... on Collection { handle }
            ... on Page { handle }
            ... on Article { handle blog { handle } }
            ... on Metaobject { handle type }
          }
        }
      }
    }
  }
`;

const LOCATION = `#graphql
  query StageSyncLocation {
    locations(first: 10) { nodes { id isActive } }
  }
`;

export async function fetchCatalog(admin: AdminGraphql): Promise<SyncRecord[]> {
  const client = throttledAdmin(admin);
  const definitions = (await paginate(client, DEFINITIONS, (data) => connection(data, "metaobjectDefinitions")))
    .map(normalizeDefinition)
    .filter((record): record is SyncRecord => record != null);
  const metaobjects: SyncRecord[] = [];
  for (const definition of definitions) {
    const type = definition.matchKey;
    const nodes = await paginate(client, METAOBJECTS, (data) => connection(data, "metaobjects"), { type });
    metaobjects.push(...nodes.map(normalizeMetaobject).filter((record): record is SyncRecord => record != null));
  }
  const products = (await paginate(client, PRODUCTS, (data) => connection(data, "products")))
    .map(normalizeProduct)
    .filter((record): record is SyncRecord => record != null);
  const collections = (await paginate(client, COLLECTIONS, (data) => connection(data, "collections")))
    .map(normalizeCollection)
    .filter((record): record is SyncRecord => record != null);
  const pages = (await paginate(client, PAGES, (data) => connection(data, "pages")))
    .map(normalizePage)
    .filter((record): record is SyncRecord => record != null);
  const blogs = (await paginate(client, BLOGS, (data) => connection(data, "blogs")))
    .map(normalizeBlog)
    .filter((record): record is SyncRecord => record != null);
  const articles: SyncRecord[] = [];
  for (const blog of blogs) {
    if (!blog.shopifyId) continue;
    const nodes = await paginate(client, ARTICLES, (data) => {
      const parent = (data.blog ?? {}) as Node;
      return connection(parent, "articles");
    }, { id: blog.shopifyId });
    articles.push(
      ...nodes.map((node) => normalizeArticle(node, blog.matchKey)).filter((record): record is SyncRecord => record != null),
    );
  }
  const menus = (await paginate(client, MENUS, (data) => connection(data, "menus")))
    .map(normalizeMenu)
    .filter((record): record is SyncRecord => record != null);
  const redirects = (await paginate(client, REDIRECTS, (data) => connection(data, "urlRedirects")))
    .map(normalizeRedirect)
    .filter((record): record is SyncRecord => record != null);
  return [...definitions, ...metaobjects, ...products, ...collections, ...pages, ...blogs, ...articles, ...menus, ...redirects];
}

export async function fetchLocationId(admin: AdminGraphql): Promise<string | null> {
  const result = await throttledAdmin(admin).graphql(LOCATION);
  const error = graphqlError(result, "Location lookup");
  if (error) throw new Error(error);
  const locations = ((result.data?.locations as Node | undefined)?.nodes as Node[] | undefined) ?? [];
  const active = locations.find((location) => location.isActive !== false);
  const id = active?.id;
  return typeof id === "string" ? id : null;
}

async function paginate(
  client: AdminGraphql,
  query: string,
  select: (data: Record<string, unknown>) => { nodes: Node[]; pageInfo: { hasNextPage?: boolean; endCursor?: string | null } },
  variables: Record<string, unknown> = {},
): Promise<Node[]> {
  const items: Node[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 200; page += 1) {
    const result = await client.graphql(query, { variables: { ...variables, cursor } });
    const error = graphqlError(result, "Catalog read");
    if (error) throw new Error(error);
    const connection = select(result.data ?? {});
    items.push(...connection.nodes);
    if (!connection.pageInfo?.hasNextPage || !connection.pageInfo.endCursor) return items;
    if (page === 199) throw new Error("This catalog is larger than the sync page limit. Contact support before retrying.");
    cursor = connection.pageInfo.endCursor;
  }
  return items;
}

function connection(data: Record<string, unknown>, key: string): { nodes: Node[]; pageInfo: { hasNextPage?: boolean; endCursor?: string | null } } {
  const value = data[key] as { nodes?: Node[]; pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } } | undefined;
  return { nodes: value?.nodes ?? [], pageInfo: value?.pageInfo ?? {} };
}
