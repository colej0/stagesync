import { Prisma } from "@prisma/client";
import prisma from "../db.server";
import { parseResourceConfig } from "../lib/config";
import type { PairingRepository } from "../lib/pairing";
import { DEFAULT_RESOURCE_CONFIG } from "../lib/types";

export function prismaPairingRepository(): PairingRepository {
  return {
    async getShopById(id) {
      const shop = await prisma.shop.findUnique({ where: { id } });
      if (!shop) return null;
      return {
        id: shop.id,
        domain: shop.domain,
        plan: shop.plan,
        uninstalledAt: shop.uninstalledAt,
        pairingFailures: shop.pairingFailures,
        pairingFailureWindowStart: shop.pairingFailureWindowStart,
      };
    },
    async countActivePairs(shopId) {
      return prisma.storePair.count({
        where: {
          status: "CONNECTED",
          OR: [{ sourceShopId: shopId }, { destinationShopId: shopId }],
        },
      });
    },
    async insertCode(input) {
      await prisma.pairingCode.create({ data: input });
    },
    async findCodeByHash(codeHash) {
      const code = await prisma.pairingCode.findFirst({ where: { codeHash }, orderBy: { createdAt: "desc" } });
      if (!code) return null;
      return { id: code.id, shopId: code.shopId, codeHash: code.codeHash, expiresAt: code.expiresAt, usedAt: code.usedAt };
    },
    async consumeCode(id, now) {
      const updated = await prisma.pairingCode.updateMany({
        where: { id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      return updated.count === 1;
    },
    async findActivePair(sourceShopId, destinationShopId) {
      const pair = await prisma.storePair.findFirst({
        where: { sourceShopId, destinationShopId, status: "CONNECTED" },
        select: { id: true },
      });
      return pair;
    },
    async insertPair(input) {
      try {
        await prisma.storePair.create({
          data: {
            id: input.id,
            sourceShopId: input.sourceShopId,
            destinationShopId: input.destinationShopId,
            resourceConfig: (input.resourceConfig ?? DEFAULT_RESOURCE_CONFIG) as unknown as Prisma.InputJsonValue,
          },
        });
        return "created";
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return "duplicate";
        throw error;
      }
    },
    async setFailures(shopId, failures, windowStart) {
      await prisma.shop.update({
        where: { id: shopId },
        data: { pairingFailures: failures, pairingFailureWindowStart: windowStart },
      });
    },
  };
}

export function readResourceConfig(value: unknown) {
  return parseResourceConfig(value) ?? DEFAULT_RESOURCE_CONFIG;
}
