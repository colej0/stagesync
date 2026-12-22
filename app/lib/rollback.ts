import { stableStringify } from "./stable";
import type { CollectionPayload, MenuPayload, RedirectPayload, SyncRecord } from "./types";

export interface SafetySnapshotData {
  version: 1;
  capturedAt: string;
  collections: SyncRecord[];
  menus: SyncRecord[];
  redirects: SyncRecord[];
}

export interface RestoreOperation {
  resource: "collection" | "menu" | "redirect";
  action: "create" | "update" | "delete";
  matchKey: string;
  shopifyId: string | null;
  payload: unknown | null;
  destinationSourceIds: string[];
}

export function emptySnapshot(capturedAt: string): SafetySnapshotData {
  return { version: 1, capturedAt, collections: [], menus: [], redirects: [] };
}

export function planRollback(snapshot: SafetySnapshotData, current: SafetySnapshotData): RestoreOperation[] {
  return [
    ...planResource("collection", snapshot.collections, current.collections, collectionView),
    ...planResource("menu", snapshot.menus, current.menus, menuView),
    ...planResource("redirect", snapshot.redirects, current.redirects, redirectView),
  ];
}

function planResource(
  resource: RestoreOperation["resource"],
  previous: SyncRecord[],
  current: SyncRecord[],
  view: (record: SyncRecord) => unknown,
): RestoreOperation[] {
  const previousByKey = index(previous);
  const currentByKey = index(current);
  const operations: RestoreOperation[] = [];

  for (const [matchKey, saved] of previousByKey) {
    const live = currentByKey.get(matchKey);
    if (!live) {
      operations.push({ resource, action: "create", matchKey, shopifyId: null, payload: saved.payload, destinationSourceIds: [] });
      continue;
    }
    if (stableStringify(view(saved)) !== stableStringify(view(live))) {
      operations.push({
        resource,
        action: "update",
        matchKey,
        shopifyId: live.shopifyId ?? saved.shopifyId,
        payload: saved.payload,
        destinationSourceIds: sourceIds(live),
      });
    }
  }

  for (const [matchKey, live] of currentByKey) {
    if (!previousByKey.has(matchKey)) {
      operations.push({
        resource,
        action: "delete",
        matchKey,
        shopifyId: live.shopifyId,
        payload: null,
        destinationSourceIds: [],
      });
    }
  }

  return operations;
}

export function snapshotFromRecords(records: SyncRecord[], capturedAt: string): SafetySnapshotData {
  return {
    version: 1,
    capturedAt,
    collections: records.filter((record) => record.type === "collection"),
    menus: records.filter((record) => record.type === "menu"),
    redirects: records.filter((record) => record.type === "redirect"),
  };
}

function sourceIds(record: SyncRecord): string[] {
  const payload = record.payload as CollectionPayload;
  return Array.isArray(payload.sourceIds) ? payload.sourceIds : [];
}

function index(records: SyncRecord[]): Map<string, SyncRecord> {
  const map = new Map<string, SyncRecord>();
  for (const record of records) {
    if (!map.has(record.matchKey)) map.set(record.matchKey, record);
  }
  return map;
}

function collectionView(record: SyncRecord): unknown {
  const payload = record.payload as CollectionPayload;
  return {
    title: payload.title,
    descriptionHtml: payload.descriptionHtml,
    sortOrder: payload.sortOrder,
    sources: payload.sources,
    productHandles: payload.productHandles,
  };
}

function menuView(record: SyncRecord): unknown {
  const payload = record.payload as MenuPayload;
  return { title: payload.title, items: payload.items };
}

function redirectView(record: SyncRecord): unknown {
  const payload = record.payload as RedirectPayload;
  return { target: payload.target };
}
