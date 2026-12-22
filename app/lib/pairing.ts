import { createHmac, randomInt, randomUUID } from "node:crypto";
import { featuresFor } from "./plans";
import { DEFAULT_RESOURCE_CONFIG, type PlanTier, type ResourceConfig } from "./types";

export const PAIRING_TTL_MS = 15 * 60 * 1000;
export const PAIRING_MAX_FAILURES = 20;
export const PAIRING_FAILURE_WINDOW_MS = 15 * 60 * 1000;

export class PairingError extends Error {
  readonly code:
    | "NOT_FOUND"
    | "EXPIRED"
    | "USED"
    | "SELF"
    | "LIMIT_SOURCE"
    | "LIMIT_DESTINATION"
    | "DUPLICATE"
    | "RATE_LIMITED"
    | "UNINSTALLED";

  constructor(code: PairingError["code"], message: string) {
    super(message);
    this.name = "PairingError";
    this.code = code;
  }
}

export interface ShopSnapshot {
  id: string;
  domain: string;
  plan: PlanTier;
  uninstalledAt: Date | null;
  pairingFailures: number;
  pairingFailureWindowStart: Date | null;
}

export interface PairingCodeSnapshot {
  id: string;
  shopId: string;
  codeHash: string;
  expiresAt: Date;
  usedAt: Date | null;
}

export interface PairingRepository {
  getShopById(id: string): Promise<ShopSnapshot | null>;
  countActivePairs(shopId: string): Promise<number>;
  insertCode(input: { id: string; shopId: string; codeHash: string; expiresAt: Date }): Promise<void>;
  findCodeByHash(codeHash: string): Promise<PairingCodeSnapshot | null>;
  consumeCode(id: string, now: Date): Promise<boolean>;
  findActivePair(sourceShopId: string, destinationShopId: string): Promise<{ id: string } | null>;
  insertPair(input: {
    id: string;
    sourceShopId: string;
    destinationShopId: string;
    resourceConfig: ResourceConfig;
  }): Promise<"created" | "duplicate">;
  setFailures(shopId: string, failures: number, windowStart: Date | null): Promise<void>;
}

export function generateNumericCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function hashPairingCode(code: string, pepper: string): string {
  return createHmac("sha256", pepper).update(code).digest("hex");
}

export function normalizePairingCode(input: string): string | null {
  const code = input.trim();
  return /^\d{6}$/.test(code) ? code : null;
}

export async function createPairingCode(input: {
  repo: PairingRepository;
  shopId: string;
  now: Date;
  pepper: string;
  randomCode?: () => string;
}): Promise<{ code: string; expiresAt: Date }> {
  const shop = await input.repo.getShopById(input.shopId);
  if (!shop || shop.uninstalledAt) {
    throw new PairingError("UNINSTALLED", "Install StageSync on this store before generating a pairing code.");
  }
  const activePairs = await input.repo.countActivePairs(shop.id);
  const limit = featuresFor(shop.plan).maxPairs;
  if (activePairs >= limit) {
    throw new PairingError(
      "LIMIT_SOURCE",
      shop.plan === "AGENCY"
        ? "Agency includes 5 connected store pairs. Disconnect one before creating another."
        : "This plan includes 1 connected store pair. Disconnect it, or upgrade to Agency for up to 5.",
    );
  }
  const code = (input.randomCode ?? generateNumericCode)();
  const expiresAt = new Date(input.now.getTime() + PAIRING_TTL_MS);
  await input.repo.insertCode({
    id: randomUUID(),
    shopId: shop.id,
    codeHash: hashPairingCode(code, input.pepper),
    expiresAt,
  });
  return { code, expiresAt };
}

export async function redeemPairingCode(input: {
  repo: PairingRepository;
  destinationShopId: string;
  code: string;
  now: Date;
  pepper: string;
}): Promise<{ id: string; sourceShopId: string; destinationShopId: string }> {
  const destination = await input.repo.getShopById(input.destinationShopId);
  if (!destination || destination.uninstalledAt) {
    throw new PairingError("UNINSTALLED", "Install StageSync on the destination store before entering a pairing code.");
  }
  if (isRateLimited(destination, input.now)) {
    throw new PairingError("RATE_LIMITED", "Too many pairing attempts. Wait 15 minutes and try again.");
  }

  const normalized = normalizePairingCode(input.code);
  const stored = normalized ? await input.repo.findCodeByHash(hashPairingCode(normalized, input.pepper)) : null;
  const fail = async (error: PairingError) => {
    await noteFailure(input.repo, destination, input.now);
    throw error;
  };

  if (!stored) return fail(new PairingError("NOT_FOUND", "That pairing code was not found."));
  if (stored.usedAt) return fail(new PairingError("USED", "That pairing code has already been used."));
  if (stored.expiresAt.getTime() <= input.now.getTime()) {
    return fail(new PairingError("EXPIRED", "That pairing code expired. Generate a new one on the source store."));
  }

  const source = await input.repo.getShopById(stored.shopId);
  if (!source || source.uninstalledAt) {
    return fail(new PairingError("UNINSTALLED", "The source store is no longer installed."));
  }
  if (source.id === destination.id) {
    return fail(new PairingError("SELF", "A store cannot be paired with itself."));
  }

  const sourceLimit = featuresFor(source.plan).maxPairs;
  const destinationLimit = featuresFor(destination.plan).maxPairs;
  if ((await input.repo.countActivePairs(source.id)) >= sourceLimit) {
    return fail(new PairingError("LIMIT_SOURCE", "The source store has reached its store pair limit."));
  }
  if ((await input.repo.countActivePairs(destination.id)) >= destinationLimit) {
    return fail(new PairingError("LIMIT_DESTINATION", "This store has reached its store pair limit."));
  }
  const existing = await input.repo.findActivePair(source.id, destination.id);
  if (existing) {
    return fail(new PairingError("DUPLICATE", "These stores are already paired."));
  }

  const consumed = await input.repo.consumeCode(stored.id, input.now);
  if (!consumed) return fail(new PairingError("USED", "That pairing code has already been used."));

  const id = randomUUID();
  const inserted = await input.repo.insertPair({
    id,
    sourceShopId: source.id,
    destinationShopId: destination.id,
    resourceConfig: DEFAULT_RESOURCE_CONFIG,
  });
  if (inserted === "duplicate") {
    throw new PairingError("DUPLICATE", "These stores are already paired.");
  }
  await input.repo.setFailures(destination.id, 0, null);
  return { id, sourceShopId: source.id, destinationShopId: destination.id };
}

function isRateLimited(shop: ShopSnapshot, now: Date): boolean {
  if (!shop.pairingFailureWindowStart) return false;
  const inWindow = now.getTime() - shop.pairingFailureWindowStart.getTime() < PAIRING_FAILURE_WINDOW_MS;
  return inWindow && shop.pairingFailures >= PAIRING_MAX_FAILURES;
}

async function noteFailure(repo: PairingRepository, shop: ShopSnapshot, now: Date): Promise<void> {
  const inWindow =
    shop.pairingFailureWindowStart != null &&
    now.getTime() - shop.pairingFailureWindowStart.getTime() < PAIRING_FAILURE_WINDOW_MS;
  const failures = inWindow ? shop.pairingFailures + 1 : 1;
  const windowStart = inWindow && shop.pairingFailureWindowStart ? shop.pairingFailureWindowStart : now;
  shop.pairingFailures = failures;
  shop.pairingFailureWindowStart = windowStart;
  await repo.setFailures(shop.id, failures, windowStart);
}
