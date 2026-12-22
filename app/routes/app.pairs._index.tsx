import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { Form, Link, useActionData, useLoaderData, useNavigation } from "@remix-run/react";
import { featuresFor } from "../lib/plans";
import prisma from "../db.server";
import { Notice } from "../components/embedded";
import { generateCodeForShop, redeemCodeForShop } from "../services/orchestrator.server";
import { actionFailure, apiSecret, requireAdmin } from "../services/request.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAdmin(request);
  const pairs = await prisma.storePair.findMany({
    where: { OR: [{ sourceShopId: shop.id }, { destinationShopId: shop.id }] },
    include: { sourceShop: true, destinationShop: true },
    orderBy: { updatedAt: "desc" },
  });
  const active = pairs.filter((pair) => pair.status === "CONNECTED").length;
  return {
    pairLimit: featuresFor(shop.plan).maxPairs,
    active,
    plan: shop.plan,
    pairs: pairs.map((pair) => ({
      id: pair.id,
      status: pair.status,
      source: pair.sourceShop.domain,
      destination: pair.destinationShop.domain,
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  try {
    const { shop } = await requireAdmin(request);
    const form = await request.formData();
    const intent = String(form.get("intent") || "");
    if (intent === "generate") {
      const created = await generateCodeForShop(shop.id, apiSecret());
      return { code: created.code, expiresAt: created.expiresAt.toISOString(), error: null as string | null };
    }
    if (intent === "redeem") {
      const code = String(form.get("code") || "");
      const pair = await redeemCodeForShop(shop.id, code, apiSecret());
      return { code: null as string | null, expiresAt: null as string | null, pairId: pair.id, error: null as string | null };
    }
    return { error: "Unknown action.", code: null, expiresAt: null };
  } catch (error) {
    return { ...actionFailure(error), code: null, expiresAt: null, pairId: null };
  }
};

export default function Pairs() {
  const data = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const pending = useNavigation().formData?.get("intent");

  return (
    <s-page heading="Store pairs">
      <s-section heading="Connection">
        <s-paragraph>
          {data.active} of {data.pairLimit} connected pairs used on the {data.plan} plan. A pairing code works once and expires after 15 minutes.
        </s-paragraph>
        {actionData?.error ? <Notice tone="critical" heading="Pairing failed">{actionData.error}</Notice> : null}
        {actionData && "pairId" in actionData && actionData.pairId ? (
          <Notice tone="success" heading="Stores paired">
            <Link to={`/app/pairs/${actionData.pairId}`} style={{ color: "#005bd3", textDecoration: "underline" }}>Open the pair</Link>
          </Notice>
        ) : null}
        {actionData?.code ? (
          <Notice tone="success" heading="Pairing code">
            {actionData.code}. Enter this on the destination store before {actionData.expiresAt?.slice(11, 16)} UTC. It will not be shown again.
          </Notice>
        ) : null}
      </s-section>
      <s-section heading="Generate a code on this source store">
        <Form method="post">
          <input type="hidden" name="intent" value="generate" />
          <s-button type="submit" variant="primary" loading={pending === "generate" ? true : undefined}>
            Generate pairing code
          </s-button>
        </Form>
      </s-section>
      <s-section heading="Enter a code on this destination store">
        <Form method="post">
          <s-stack direction="block" gap="base">
            <input type="hidden" name="intent" value="redeem" />
            <s-text-field label="6-digit pairing code" name="code" required defaultValue="" />
            <s-button type="submit" variant="primary" loading={pending === "redeem" ? true : undefined}>
              Connect stores
            </s-button>
          </s-stack>
        </Form>
      </s-section>
      <s-section heading="Existing pairs">
        {data.pairs.length === 0 ? (
          <s-paragraph>No pairs include this store yet.</s-paragraph>
        ) : (
          <s-stack direction="block" gap="base">
            {data.pairs.map((pair) => (
              <Link key={pair.id} to={`/app/pairs/${pair.id}`} style={{ color: "#005bd3", textDecoration: "underline" }}>
                {pair.source} → {pair.destination} ({pair.status})
              </Link>
            ))}
          </s-stack>
        )}
      </s-section>
    </s-page>
  );
}
