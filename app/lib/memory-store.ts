import { DEFAULT_RESOURCE_CONFIG, type ResourceConfig } from "./types";
import type { PairingCodeSnapshot, PairingRepository, ShopSnapshot } from "./pairing";

interface StoredPair {
  id: string;
  sourceShopId: string;
  destinationShopId: string;
  status: "CONNECTED" | "DISCONNECTED";
  resourceConfig: ResourceConfig;
}

export class MemoryPairingRepository implements PairingRepository {
  readonly shops = new Map<string, ShopSnapshot>();
  readonly codes: PairingCodeSnapshot[] = [];
  readonly pairs: StoredPair[] = [];

  constructor(shops: ShopSnapshot[] = []) {
    for (const shop of shops) this.shops.set(shop.id, { ...shop });
  }

  async getShopById(id: string): Promise<ShopSnapshot | null> {
    const shop = this.shops.get(id);
    return shop ? { ...shop } : null;
  }

  async countActivePairs(shopId: string): Promise<number> {
    return this.pairs.filter(
      (pair) => pair.status === "CONNECTED" && (pair.sourceShopId === shopId || pair.destinationShopId === shopId),
    ).length;
  }

  async insertCode(input: { id: string; shopId: string; codeHash: string; expiresAt: Date }): Promise<void> {
    this.codes.push({ ...input, usedAt: null });
  }

  async findCodeByHash(codeHash: string): Promise<PairingCodeSnapshot | null> {
    const code = this.codes.find((entry) => entry.codeHash === codeHash);
    return code ? { ...code } : null;
  }

  async consumeCode(id: string, now: Date): Promise<boolean> {
    const code = this.codes.find((entry) => entry.id === id);
    if (!code || code.usedAt || code.expiresAt.getTime() <= now.getTime()) return false;
    code.usedAt = now;
    return true;
  }

  async findActivePair(sourceShopId: string, destinationShopId: string): Promise<{ id: string } | null> {
    const pair = this.pairs.find(
      (entry) => entry.status === "CONNECTED" && entry.sourceShopId === sourceShopId && entry.destinationShopId === destinationShopId,
    );
    return pair ? { id: pair.id } : null;
  }

  async insertPair(input: {
    id: string;
    sourceShopId: string;
    destinationShopId: string;
    resourceConfig: ResourceConfig;
  }): Promise<"created" | "duplicate"> {
    const existing = this.pairs.find(
      (pair) => pair.sourceShopId === input.sourceShopId && pair.destinationShopId === input.destinationShopId && pair.status === "CONNECTED",
    );
    if (existing) return "duplicate";
    this.pairs.push({ ...input, status: "CONNECTED", resourceConfig: input.resourceConfig ?? DEFAULT_RESOURCE_CONFIG });
    return "created";
  }

  async setFailures(shopId: string, failures: number, windowStart: Date | null): Promise<void> {
    const shop = this.shops.get(shopId);
    if (!shop) return;
    shop.pairingFailures = failures;
    shop.pairingFailureWindowStart = windowStart;
  }

  disconnect(pairId: string): void {
    const pair = this.pairs.find((entry) => entry.id === pairId);
    if (pair) pair.status = "DISCONNECTED";
  }
}

export function shop(partial: Partial<ShopSnapshot> & Pick<ShopSnapshot, "id" | "domain" | "plan">): ShopSnapshot {
  return {
    uninstalledAt: null,
    pairingFailures: 0,
    pairingFailureWindowStart: null,
    ...partial,
  };
}
