import prisma from "../db.server";

export function normalizeShopDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}

export async function ensureShop(domain: string, name?: string | null) {
  const normalized = normalizeShopDomain(domain);
  return prisma.shop.upsert({
    where: { domain: normalized },
    create: { domain: normalized, name: name ?? null },
    update: {
      uninstalledAt: null,
      ...(name ? { name } : {}),
    },
  });
}

export async function offlineSessionShops(domains: string[]): Promise<Set<string>> {
  if (!domains.length) return new Set();
  const sessions = await prisma.session.findMany({
    where: { shop: { in: domains }, isOnline: false },
    select: { shop: true },
  });
  return new Set(sessions.map((session) => session.shop));
}
