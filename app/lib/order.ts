import { SYNC_DEPENDENCY_ORDER, type DiffEntry, type ResourceType } from "./types";

const RANK = new Map<ResourceType, number>(SYNC_DEPENDENCY_ORDER.map((type, index) => [type, index]));

export function orderDiffEntries(entries: DiffEntry[]): DiffEntry[] {
  return [...entries].sort((left, right) => {
    const rank = (RANK.get(left.type) ?? 0) - (RANK.get(right.type) ?? 0);
    if (rank !== 0) return rank;
    return left.sourceMatchKey.localeCompare(right.sourceMatchKey);
  });
}
