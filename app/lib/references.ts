import { idKey, type MetaobjectFieldPayload, type ReferenceKind, type ResourceType } from "./types";

const KIND_TO_TYPE: Record<ReferenceKind, ResourceType> = {
  product: "product",
  collection: "collection",
  page: "page",
  blog: "blog",
  article: "article",
  metaobject: "metaobject",
};

export function remapMetaobjectFields(
  fields: MetaobjectFieldPayload[],
  ids: Map<string, string>,
): { fields: Array<{ key: string; value: string }>; unresolved: string[] } {
  const resolved: Array<{ key: string; value: string }> = [];
  const unresolved: string[] = [];
  for (const field of fields) {
    if (!field.reference && field.value.startsWith("gid://")) {
      unresolved.push(field.key);
      continue;
    }
    if (!field.reference) {
      resolved.push({ key: field.key, value: field.value });
      continue;
    }
    const id = ids.get(idKey(KIND_TO_TYPE[field.reference.kind], field.reference.handle));
    if (!id) {
      unresolved.push(field.key);
      continue;
    }
    resolved.push({ key: field.key, value: id });
  }
  return { fields: resolved, unresolved };
}
