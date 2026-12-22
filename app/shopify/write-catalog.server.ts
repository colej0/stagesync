import { buildCollectionMutation } from "../lib/collections";
import { planDefinitionUpdate } from "../lib/definitions";
import { remapMenuItems } from "../lib/menus";
import { buildProductSetVariables } from "../lib/product-input";
import { remapMetaobjectFields } from "../lib/references";
import type { RestoreOperation } from "../lib/rollback";
import { graphqlError, userError, type AdminGraphql } from "../lib/throttle";
import type {
  ArticlePayload,
  BlogPayload,
  CollectionPayload,
  MenuPayload,
  MetaobjectDefinitionPayload,
  MetaobjectPayload,
  PagePayload,
  ProductPayload,
  RedirectPayload,
} from "../lib/types";
import type { CatalogWriter, UpsertRequest } from "../lib/runner";
import { throttledAdmin } from "./graphql.server";

const COMMENT_POLICIES = new Set(["AUTO_PUBLISHED", "CLOSED", "MODERATED"]);

export function createCatalogWriter(
  admin: AdminGraphql,
  options: {
    locationId?: string | null;
    /** Lazily resolves the destination location on the first product write (after caps/blocks are checked). */
    resolveLocationId?: () => Promise<string | null>;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): CatalogWriter {
  const client = throttledAdmin(admin, options.sleep);
  let resolved: Promise<string | null> | null = null;
  const locationFor = (skipInventory: boolean): Promise<string | null> => {
    if (skipInventory) return Promise.resolve(null);
    if (!options.resolveLocationId) return Promise.resolve(options.locationId ?? null);
    resolved ??= options.resolveLocationId().catch(() => null);
    return resolved;
  };
  return {
    async upsert(request) {
      switch (request.record.type) {
        case "product":
          return writeProduct(client, request, await locationFor(request.rules.skipInventory));
        case "collection":
          return writeCollection(client, request);
        case "page":
          return writePage(client, request);
        case "blog":
          return writeBlog(client, request);
        case "article":
          return writeArticle(client, request);
        case "menu":
          return writeMenu(client, request);
        case "redirect":
          return writeRedirect(client, request);
        case "metaobject_definition":
          return writeDefinition(client, request);
        case "metaobject":
          return writeMetaobject(client, request);
        default: {
          const unreachable: never = request.record.type;
          throw new Error(`Unsupported resource ${String(unreachable)}`);
        }
      }
    },
  };
}

export async function applyRestore(
  admin: AdminGraphql,
  operations: RestoreOperation[],
  ids: Map<string, string>,
  sleep?: (ms: number) => Promise<void>,
): Promise<Array<{ matchKey: string; action: string; error: string | null }>> {
  const client = throttledAdmin(admin, sleep);
  const productIds = handlesFor(ids, "product");
  const results: Array<{ matchKey: string; action: string; error: string | null }> = [];
  for (const operation of operations) {
    try {
      if (operation.resource === "collection") {
        await restoreCollection(client, operation, productIds);
      } else if (operation.resource === "menu") {
        await restoreMenu(client, operation, ids);
      } else {
        await restoreRedirect(client, operation);
      }
      results.push({ matchKey: operation.matchKey, action: operation.action, error: null });
    } catch (error) {
      results.push({
        matchKey: operation.matchKey,
        action: operation.action,
        error: error instanceof Error ? error.message : "Rollback step failed.",
      });
    }
  }
  return results;
}

async function writeProduct(client: AdminGraphql, request: UpsertRequest, locationId: string | null) {
  const source = request.record.payload as ProductPayload;
  const destination = (request.destination?.payload as ProductPayload | undefined) ?? null;
  const built = buildProductSetVariables({
    source,
    destination,
    destinationId: request.destination?.shopifyId ?? null,
    rules: request.rules,
    action: request.action,
    locationId,
  });
  const payload = await mutate<{ product?: { id?: string } }>(
    client,
    `#graphql
      mutation StageSyncProductSet($identifier: ProductSetIdentifiers, $input: ProductSetInput!, $synchronous: Boolean!) {
        productSet(identifier: $identifier, input: $input, synchronous: $synchronous) {
          product { id handle }
          userErrors { field message }
        }
      }`,
    { identifier: built.identifier, input: built.input, synchronous: true },
    "productSet",
    `Product ${source.handle}`,
  );
  const id = payload.product?.id;
  if (!id) throw new Error(`Product ${source.handle} did not return an id.`);
  return { id, warning: built.skippedMetafields.length ? `Skipped metafields: ${built.skippedMetafields.join(", ")}` : undefined };
}

async function writeCollection(client: AdminGraphql, request: UpsertRequest) {
  const payload = request.record.payload as CollectionPayload;
  const destination = request.destination?.payload as CollectionPayload | undefined;
  const built = buildCollectionMutation({
    payload,
    destinationId: request.destination?.shopifyId ?? null,
    destinationSourceIds: destination?.sourceIds ?? [],
    productIdByHandle: handlesFor(request.ids, "product"),
  });
  if ("error" in built) throw new Error(built.error);
  if (built.mutation === "create") {
    const created = await mutate<{ collection?: { id?: string } }>(
      client,
      `#graphql
        mutation StageSyncCollectionCreate($collection: CollectionCreateInput!) {
          collectionCreate(collection: $collection) {
            collection { id handle }
            userErrors { field message }
          }
        }`,
      built.variables,
      "collectionCreate",
      `Collection ${payload.handle}`,
    );
    if (!created.collection?.id) throw new Error(`Collection ${payload.handle} did not return an id.`);
    return { id: created.collection.id };
  }
  const updated = await mutate<{ collection?: { id?: string } }>(
    client,
    `#graphql
      mutation StageSyncCollectionUpdate($collection: CollectionUpdateInput!) {
        collectionUpdate(collection: $collection) {
          collection { id handle }
          userErrors { field message }
        }
      }`,
    built.variables,
    "collectionUpdate",
    `Collection ${payload.handle}`,
  );
  return { id: updated.collection?.id || request.destination?.shopifyId || "" };
}

async function writePage(client: AdminGraphql, request: UpsertRequest) {
  const page = request.record.payload as PagePayload;
  const input = {
    title: page.title,
    handle: page.handle,
    body: page.body,
    isPublished: page.isPublished,
    templateSuffix: page.templateSuffix,
  };
  if (!request.destination?.shopifyId) {
    const created = await mutate<{ page?: { id?: string } }>(
      client,
      `#graphql
        mutation StageSyncPageCreate($page: PageCreateInput!) {
          pageCreate(page: $page) { page { id handle } userErrors { field message } }
        }`,
      { page: input },
      "pageCreate",
      `Page ${page.handle}`,
    );
    if (!created.page?.id) throw new Error(`Page ${page.handle} did not return an id.`);
    return { id: created.page.id };
  }
  const updated = await mutate<{ page?: { id?: string } }>(
    client,
    `#graphql
      mutation StageSyncPageUpdate($id: ID!, $page: PageUpdateInput!) {
        pageUpdate(id: $id, page: $page) { page { id handle } userErrors { field message } }
      }`,
    { id: request.destination.shopifyId, page: input },
    "pageUpdate",
    `Page ${page.handle}`,
  );
  return { id: updated.page?.id || request.destination.shopifyId };
}

async function writeBlog(client: AdminGraphql, request: UpsertRequest) {
  const blog = request.record.payload as BlogPayload;
  const input: Record<string, unknown> = { title: blog.title, handle: blog.handle, templateSuffix: blog.templateSuffix };
  if (blog.commentPolicy && COMMENT_POLICIES.has(blog.commentPolicy)) input.commentPolicy = blog.commentPolicy;
  if (!request.destination?.shopifyId) {
    const created = await mutate<{ blog?: { id?: string } }>(
      client,
      `#graphql
        mutation StageSyncBlogCreate($blog: BlogCreateInput!) {
          blogCreate(blog: $blog) { blog { id handle } userErrors { field message } }
        }`,
      { blog: input },
      "blogCreate",
      `Blog ${blog.handle}`,
    );
    if (!created.blog?.id) throw new Error(`Blog ${blog.handle} did not return an id.`);
    return { id: created.blog.id };
  }
  const updated = await mutate<{ blog?: { id?: string } }>(
    client,
    `#graphql
      mutation StageSyncBlogUpdate($id: ID!, $blog: BlogUpdateInput!) {
        blogUpdate(id: $id, blog: $blog) { blog { id handle } userErrors { field message } }
      }`,
    { id: request.destination.shopifyId, blog: input },
    "blogUpdate",
    `Blog ${blog.handle}`,
  );
  return { id: updated.blog?.id || request.destination.shopifyId };
}

async function writeArticle(client: AdminGraphql, request: UpsertRequest) {
  const article = request.record.payload as ArticlePayload;
  const blogId = request.ids.get(`blog:${article.blogHandle}`);
  if (!blogId) throw new Error(`Blog ${article.blogHandle} is not on the destination store yet.`);
  const input: Record<string, unknown> = {
    blogId,
    title: article.title,
    handle: article.handle,
    body: article.body,
    summary: article.summary,
    author: { name: article.author || "StageSync" },
    tags: article.tags,
    isPublished: article.isPublished,
    templateSuffix: article.templateSuffix,
  };
  if (article.imageUrl) input.image = { url: article.imageUrl, altText: article.imageAlt };
  if (!request.destination?.shopifyId) {
    const created = await mutate<{ article?: { id?: string } }>(
      client,
      `#graphql
        mutation StageSyncArticleCreate($article: ArticleCreateInput!) {
          articleCreate(article: $article) { article { id handle } userErrors { field message } }
        }`,
      { article: input },
      "articleCreate",
      `Article ${article.blogHandle}/${article.handle}`,
    );
    if (!created.article?.id) throw new Error(`Article ${article.handle} did not return an id.`);
    return { id: created.article.id };
  }
  const { blogId: _blogId, ...articleUpdate } = input;
  const updated = await mutate<{ article?: { id?: string } }>(
    client,
    `#graphql
      mutation StageSyncArticleUpdate($id: ID!, $article: ArticleUpdateInput!) {
        articleUpdate(id: $id, article: $article) { article { id handle } userErrors { field message } }
      }`,
    { id: request.destination.shopifyId, article: articleUpdate },
    "articleUpdate",
    `Article ${article.handle}`,
  );
  return { id: updated.article?.id || request.destination.shopifyId };
}

async function writeMenu(client: AdminGraphql, request: UpsertRequest) {
  const menu = request.record.payload as MenuPayload;
  const items = remapMenuItems(menu.items, request.ids);
  if (!request.destination?.shopifyId) {
    const created = await mutate<{ menu?: { id?: string } }>(
      client,
      `#graphql
        mutation StageSyncMenuCreate($title: String!, $handle: String!, $items: [MenuItemCreateInput!]!) {
          menuCreate(title: $title, handle: $handle, items: $items) {
            menu { id handle }
            userErrors { field message }
          }
        }`,
      { title: menu.title, handle: menu.handle, items },
      "menuCreate",
      `Menu ${menu.handle}`,
    );
    if (!created.menu?.id) throw new Error(`Menu ${menu.handle} did not return an id.`);
    return { id: created.menu.id };
  }
  const updated = await mutate<{ menu?: { id?: string } }>(
    client,
    `#graphql
      mutation StageSyncMenuUpdate($id: ID!, $title: String!, $handle: String!, $items: [MenuItemUpdateInput!]!) {
        menuUpdate(id: $id, title: $title, handle: $handle, items: $items) {
          menu { id handle }
          userErrors { field message }
        }
      }`,
    { id: request.destination.shopifyId, title: menu.title, handle: menu.handle, items },
    "menuUpdate",
    `Menu ${menu.handle}`,
  );
  return { id: updated.menu?.id || request.destination.shopifyId };
}

async function writeRedirect(client: AdminGraphql, request: UpsertRequest) {
  const redirect = request.record.payload as RedirectPayload;
  const urlRedirect = { path: redirect.path, target: redirect.target };
  if (!request.destination?.shopifyId) {
    const created = await mutate<{ urlRedirect?: { id?: string } }>(
      client,
      `#graphql
        mutation StageSyncRedirectCreate($urlRedirect: UrlRedirectInput!) {
          urlRedirectCreate(urlRedirect: $urlRedirect) { urlRedirect { id path target } userErrors { field message } }
        }`,
      { urlRedirect },
      "urlRedirectCreate",
      `Redirect ${redirect.path}`,
    );
    if (!created.urlRedirect?.id) throw new Error(`Redirect ${redirect.path} did not return an id.`);
    return { id: created.urlRedirect.id };
  }
  const updated = await mutate<{ urlRedirect?: { id?: string } }>(
    client,
    `#graphql
      mutation StageSyncRedirectUpdate($id: ID!, $urlRedirect: UrlRedirectInput!) {
        urlRedirectUpdate(id: $id, urlRedirect: $urlRedirect) { urlRedirect { id path target } userErrors { field message } }
      }`,
    { id: request.destination.shopifyId, urlRedirect },
    "urlRedirectUpdate",
    `Redirect ${redirect.path}`,
  );
  return { id: updated.urlRedirect?.id || request.destination.shopifyId };
}

async function writeDefinition(client: AdminGraphql, request: UpsertRequest) {
  const definition = request.record.payload as MetaobjectDefinitionPayload;
  if (!request.destination?.shopifyId) {
    const created = await mutate<{ metaobjectDefinition?: { id?: string } }>(
      client,
      `#graphql
        mutation StageSyncDefinitionCreate($definition: MetaobjectDefinitionCreateInput!) {
          metaobjectDefinitionCreate(definition: $definition) {
            metaobjectDefinition { id type }
            userErrors { field message }
          }
        }`,
      {
        definition: {
          type: definition.type,
          name: definition.name,
          description: definition.description,
          displayNameKey: definition.displayNameKey,
          fieldDefinitions: definition.fields.map((field) => ({
            key: field.key,
            name: field.name,
            type: field.type,
            required: field.required,
            description: field.description,
          })),
        },
      },
      "metaobjectDefinitionCreate",
      `Metaobject definition ${definition.type}`,
    );
    if (!created.metaobjectDefinition?.id) throw new Error(`Definition ${definition.type} did not return an id.`);
    return { id: created.metaobjectDefinition.id };
  }
  const destination = request.destination.payload as MetaobjectDefinitionPayload;
  const planned = planDefinitionUpdate(definition, destination);
  if (!planned.ok) throw new Error(planned.error);
  const updated = await mutate<{ metaobjectDefinition?: { id?: string } }>(
    client,
    `#graphql
      mutation StageSyncDefinitionUpdate($id: ID!, $definition: MetaobjectDefinitionUpdateInput!) {
        metaobjectDefinitionUpdate(id: $id, definition: $definition) {
          metaobjectDefinition { id type }
          userErrors { field message }
        }
      }`,
    {
      id: request.destination.shopifyId,
      definition: {
        name: definition.name,
        description: definition.description,
        displayNameKey: definition.displayNameKey,
        fieldDefinitions: planned.fieldDefinitions,
      },
    },
    "metaobjectDefinitionUpdate",
    `Metaobject definition ${definition.type}`,
  );
  return { id: updated.metaobjectDefinition?.id || request.destination.shopifyId };
}

async function writeMetaobject(client: AdminGraphql, request: UpsertRequest) {
  const metaobject = request.record.payload as MetaobjectPayload;
  const fields = remapMetaobjectFields(metaobject.fields, request.ids);
  if (fields.unresolved.length) {
    throw new Error(`Unresolved references on ${metaobject.type}/${metaobject.handle}: ${fields.unresolved.join(", ")}`);
  }
  const upserted = await mutate<{ metaobject?: { id?: string } }>(
    client,
    `#graphql
      mutation StageSyncMetaobjectUpsert($handle: MetaobjectHandleInput!, $metaobject: MetaobjectUpsertInput!) {
        metaobjectUpsert(handle: $handle, metaobject: $metaobject) {
          metaobject { id handle }
          userErrors { field message }
        }
      }`,
    { handle: { type: metaobject.type, handle: metaobject.handle }, metaobject: { fields: fields.fields } },
    "metaobjectUpsert",
    `Metaobject ${metaobject.type}/${metaobject.handle}`,
  );
  if (!upserted.metaobject?.id) throw new Error(`Metaobject ${metaobject.handle} did not return an id.`);
  return { id: upserted.metaobject.id };
}

async function restoreCollection(client: AdminGraphql, operation: RestoreOperation, productIds: Map<string, string>) {
  if (operation.action === "delete") {
    if (!operation.shopifyId) throw new Error(`Collection ${operation.matchKey} has no id to delete.`);
    await mutate(
      client,
      `#graphql
        mutation StageSyncCollectionDelete($input: CollectionDeleteInput!) {
          collectionDelete(input: $input) { deletedCollectionId userErrors { field message } }
        }`,
      { input: { id: operation.shopifyId } },
      "collectionDelete",
      `Delete collection ${operation.matchKey}`,
    );
    return;
  }
  const payload = operation.payload as CollectionPayload;
  const built = buildCollectionMutation({
    payload,
    destinationId: operation.action === "update" ? operation.shopifyId : null,
    destinationSourceIds: operation.destinationSourceIds,
    productIdByHandle: productIds,
  });
  if ("error" in built) throw new Error(built.error);
  const key = built.mutation === "create" ? "collectionCreate" : "collectionUpdate";
  const mutation =
    built.mutation === "create"
      ? `#graphql
        mutation StageSyncCollectionCreate($collection: CollectionCreateInput!) {
          collectionCreate(collection: $collection) { collection { id } userErrors { field message } }
        }`
      : `#graphql
        mutation StageSyncCollectionUpdate($collection: CollectionUpdateInput!) {
          collectionUpdate(collection: $collection) { collection { id } userErrors { field message } }
        }`;
  await mutate(client, mutation, built.variables, key, `Restore collection ${operation.matchKey}`);
}

async function restoreMenu(client: AdminGraphql, operation: RestoreOperation, ids: Map<string, string>) {
  if (operation.action === "delete") {
    if (!operation.shopifyId) throw new Error(`Menu ${operation.matchKey} has no id to delete.`);
    await mutate(
      client,
      `#graphql
        mutation StageSyncMenuDelete($id: ID!) {
          menuDelete(id: $id) { deletedMenuId userErrors { field message } }
        }`,
      { id: operation.shopifyId },
      "menuDelete",
      `Delete menu ${operation.matchKey}`,
    );
    return;
  }
  const menu = operation.payload as MenuPayload;
  const items = remapMenuItems(menu.items, ids);
  if (operation.action === "create" || !operation.shopifyId) {
    await mutate(
      client,
      `#graphql
        mutation StageSyncMenuCreate($title: String!, $handle: String!, $items: [MenuItemCreateInput!]!) {
          menuCreate(title: $title, handle: $handle, items: $items) { menu { id } userErrors { field message } }
        }`,
      { title: menu.title, handle: menu.handle, items },
      "menuCreate",
      `Restore menu ${menu.handle}`,
    );
    return;
  }
  await mutate(
    client,
    `#graphql
      mutation StageSyncMenuUpdate($id: ID!, $title: String!, $handle: String!, $items: [MenuItemUpdateInput!]!) {
        menuUpdate(id: $id, title: $title, handle: $handle, items: $items) { menu { id } userErrors { field message } }
      }`,
    { id: operation.shopifyId, title: menu.title, handle: menu.handle, items },
    "menuUpdate",
    `Restore menu ${menu.handle}`,
  );
}

async function restoreRedirect(client: AdminGraphql, operation: RestoreOperation) {
  if (operation.action === "delete") {
    if (!operation.shopifyId) throw new Error(`Redirect ${operation.matchKey} has no id to delete.`);
    await mutate(
      client,
      `#graphql
        mutation StageSyncRedirectDelete($id: ID!) {
          urlRedirectDelete(id: $id) { deletedUrlRedirectId userErrors { field message } }
        }`,
      { id: operation.shopifyId },
      "urlRedirectDelete",
      `Delete redirect ${operation.matchKey}`,
    );
    return;
  }
  const redirect = operation.payload as RedirectPayload;
  if (operation.action === "create" || !operation.shopifyId) {
    await mutate(
      client,
      `#graphql
        mutation StageSyncRedirectCreate($urlRedirect: UrlRedirectInput!) {
          urlRedirectCreate(urlRedirect: $urlRedirect) { urlRedirect { id } userErrors { field message } }
        }`,
      { urlRedirect: { path: redirect.path, target: redirect.target } },
      "urlRedirectCreate",
      `Restore redirect ${redirect.path}`,
    );
    return;
  }
  await mutate(
    client,
    `#graphql
      mutation StageSyncRedirectUpdate($id: ID!, $urlRedirect: UrlRedirectInput!) {
        urlRedirectUpdate(id: $id, urlRedirect: $urlRedirect) { urlRedirect { id } userErrors { field message } }
      }`,
    { id: operation.shopifyId, urlRedirect: { path: redirect.path, target: redirect.target } },
    "urlRedirectUpdate",
    `Restore redirect ${redirect.path}`,
  );
}

function handlesFor(ids: Map<string, string>, type: string): Map<string, string> {
  const prefix = `${type}:`;
  const map = new Map<string, string>();
  for (const [key, id] of ids) {
    if (key.startsWith(prefix)) map.set(key.slice(prefix.length), id);
  }
  return map;
}

async function mutate<T>(client: AdminGraphql, query: string, variables: Record<string, unknown>, key: string, label: string): Promise<T> {
  const result = await client.graphql(query, { variables });
  const error = graphqlError(result, label);
  if (error) throw new Error(error);
  const payload = (result.data?.[key] ?? null) as { userErrors?: Array<{ message: string }> } | null;
  const failure = userError(payload, label);
  if (failure) throw new Error(failure);
  if (!payload) throw new Error(`${label} returned an empty payload.`);
  return payload as T;
}
