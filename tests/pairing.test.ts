import { describe, expect, it } from "vitest";
import { MemoryPairingRepository, shop } from "../app/lib/memory-store";
import { PAIRING_TTL_MS, PairingError, createPairingCode, hashPairingCode, redeemPairingCode } from "../app/lib/pairing";

const pepper = "pepper";
const now = new Date("2026-03-01T12:00:00.000Z");

function repoWith(...plans: Array<["src" | "dest" | string, "FREE" | "PRO" | "AGENCY"]>) {
  return new MemoryPairingRepository(plans.map(([id, plan]) => shop({ id, domain: `${id}.myshopify.com`, plan })));
}

async function issue(repo: MemoryPairingRepository, shopId: string, code = "123456", at = now) {
  return createPairingCode({ repo, shopId, now: at, pepper, randomCode: () => code });
}

describe("pairing codes", () => {
  it("stores an hmac, expires in 15 minutes, and works once", async () => {
    const repo = repoWith(["src", "FREE"], ["dest", "FREE"]);
    const created = await issue(repo, "src", "246810");
    expect(created.expiresAt.getTime() - now.getTime()).toBe(PAIRING_TTL_MS);
    expect(repo.codes[0]?.codeHash).toBe(hashPairingCode("246810", pepper));
    expect(repo.codes[0]?.codeHash).not.toBe("246810");

    const pair = await redeemPairingCode({ repo, destinationShopId: "dest", code: "246810", now, pepper });
    expect(pair.sourceShopId).toBe("src");
    await expect(redeemPairingCode({ repo, destinationShopId: "dest", code: "246810", now, pepper })).rejects.toMatchObject({
      code: "USED",
    });
    expect(repo.pairs).toHaveLength(1);
  });

  it("rejects an expired code without consuming it", async () => {
    const repo = repoWith(["src", "PRO"], ["dest", "PRO"]);
    const created = await issue(repo, "src");
    await expect(
      redeemPairingCode({ repo, destinationShopId: "dest", code: "123456", now: created.expiresAt, pepper }),
    ).rejects.toBeInstanceOf(PairingError);
    expect(repo.codes[0]?.usedAt).toBeNull();
    expect(repo.pairs).toHaveLength(0);
  });

  it("does not let a store pair with itself", async () => {
    const repo = repoWith(["src", "PRO"]);
    await issue(repo, "src");
    await expect(redeemPairingCode({ repo, destinationShopId: "src", code: "123456", now, pepper })).rejects.toMatchObject({
      code: "SELF",
    });
    expect(repo.codes[0]?.usedAt).toBeNull();
  });

  it("enforces one pair on Free and Pro, and five on Agency", async () => {
    const free = repoWith(["src", "FREE"], ["dest", "FREE"], ["other", "FREE"]);
    await issue(free, "src", "111111");
    await issue(free, "src", "222222");
    await redeemPairingCode({ repo: free, destinationShopId: "dest", code: "111111", now, pepper });
    await expect(redeemPairingCode({ repo: free, destinationShopId: "other", code: "222222", now, pepper })).rejects.toMatchObject({
      code: "LIMIT_SOURCE",
    });

    const pro = repoWith(["src", "PRO"], ["dest", "PRO"], ["other", "PRO"]);
    await issue(pro, "src", "111111");
    await issue(pro, "src", "222222");
    await redeemPairingCode({ repo: pro, destinationShopId: "dest", code: "111111", now, pepper });
    await expect(redeemPairingCode({ repo: pro, destinationShopId: "other", code: "222222", now, pepper })).rejects.toMatchObject({
      code: "LIMIT_SOURCE",
    });

    const agency = repoWith(
      ["src", "AGENCY"],
      ["d1", "FREE"],
      ["d2", "FREE"],
      ["d3", "FREE"],
      ["d4", "FREE"],
      ["d5", "FREE"],
      ["d6", "FREE"],
    );
    for (let index = 1; index <= 6; index += 1) {
      await issue(agency, "src", String(index).repeat(6));
    }
    for (let index = 1; index <= 5; index += 1) {
      await redeemPairingCode({ repo: agency, destinationShopId: `d${index}`, code: String(index).repeat(6), now, pepper });
    }
    await expect(redeemPairingCode({ repo: agency, destinationShopId: "d6", code: "666666", now, pepper })).rejects.toMatchObject({
      code: "LIMIT_SOURCE",
    });
    expect(await agency.countActivePairs("src")).toBe(5);
    expect(agency.codes.find((code) => code.codeHash === hashPairingCode("666666", pepper))?.usedAt).toBeNull();
  });

  it("lets a disconnected pair free the slot", async () => {
    const repo = repoWith(["src", "FREE"], ["dest", "FREE"]);
    await issue(repo, "src", "111111");
    const pair = await redeemPairingCode({ repo, destinationShopId: "dest", code: "111111", now, pepper });
    repo.disconnect(pair.id);
    expect(await repo.countActivePairs("src")).toBe(0);
    await issue(repo, "src", "333333");
    await redeemPairingCode({ repo, destinationShopId: "dest", code: "333333", now, pepper });
    expect(await repo.countActivePairs("src")).toBe(1);
  });

  it("does not consume a code when the same stores are already paired", async () => {
    const repo = repoWith(["src", "AGENCY"], ["dest", "AGENCY"]);
    await issue(repo, "src", "111111");
    await issue(repo, "src", "444444");
    await redeemPairingCode({ repo, destinationShopId: "dest", code: "111111", now, pepper });
    await expect(redeemPairingCode({ repo, destinationShopId: "dest", code: "444444", now, pepper })).rejects.toMatchObject({
      code: "DUPLICATE",
    });
    expect(repo.codes.find((code) => code.codeHash === hashPairingCode("444444", pepper))?.usedAt).toBeNull();
  });

  it("stops accepting attempts after 20 failures in the window", async () => {
    const repo = repoWith(["src", "PRO"], ["dest", "PRO"]);
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await expect(redeemPairingCode({ repo, destinationShopId: "dest", code: "000000", now, pepper })).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    }
    await expect(redeemPairingCode({ repo, destinationShopId: "dest", code: "000000", now, pepper })).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });
  });
});
