import type { MetaobjectDefinitionPayload } from "./types";

export type DefinitionOperation =
  | { create: { key: string; name: string; type: string; required: boolean; description?: string } }
  | { update: { key: string; name: string; required: boolean; description?: string } }
  | { delete: { key: string } };

export function planDefinitionUpdate(
  source: MetaobjectDefinitionPayload,
  destination: MetaobjectDefinitionPayload,
): { ok: true; fieldDefinitions: DefinitionOperation[] } | { ok: false; error: string } {
  const destinationByKey = new Map(destination.fields.map((field) => [field.key, field]));
  const operations: DefinitionOperation[] = [];
  for (const field of source.fields) {
    const existing = destinationByKey.get(field.key);
    if (!existing) {
      operations.push({
        create: {
          key: field.key,
          name: field.name,
          type: field.type,
          required: field.required,
          ...(field.description ? { description: field.description } : {}),
        },
      });
      continue;
    }
    if (existing.type !== field.type) {
      return {
        ok: false,
        error: `Metaobject field ${field.key} changed type from ${existing.type} to ${field.type}. StageSync will not delete entries to force that change.`,
      };
    }
    operations.push({
      update: {
        key: field.key,
        name: field.name,
        required: field.required,
        ...(field.description ? { description: field.description } : {}),
      },
    });
  }
  for (const field of destination.fields) {
    if (!source.fields.some((candidate) => candidate.key === field.key)) {
      operations.push({ delete: { key: field.key } });
    }
  }
  return { ok: true, fieldDefinitions: operations };
}
