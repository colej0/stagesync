import type { LoaderFunctionArgs } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import { SUPPORT_EMAIL } from "../lib/copy";
import { featuresFor, managedPricingUrl, PLAN_CATALOG } from "../lib/plans";
import { UpgradeLink } from "../components/embedded";
import { requireAdmin } from "../services/request.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, shop } = await requireAdmin(request);
  return {
    shop: session.shop,
    plan: shop.plan,
    features: featuresFor(shop.plan),
    pricingUrl: managedPricingUrl(session.shop, process.env.SHOPIFY_APP_HANDLE || ""),
    plans: PLAN_CATALOG,
  };
};

export default function Settings() {
  const data = useLoaderData<typeof loader>();
  return (
    <s-page heading="Settings">
      <s-section heading="Plan">
        <s-paragraph>
          {data.shop} is on {data.plan}. Shopify hosts billing. A trial, when Shopify reports the subscription as active, is treated as the paid plan.
        </s-paragraph>
        <UpgradeLink href={data.pricingUrl} />
      </s-section>
      <s-section heading="Plans">
        <s-stack direction="block" gap="base">
          {data.plans.map((plan) => (
            <s-paragraph key={plan.id}>
              {plan.name} ({plan.price}). {plan.detail}
            </s-paragraph>
          ))}
        </s-stack>
      </s-section>
      <s-section heading="This plan includes">
        <s-paragraph>
          {data.features.maxPairs} store {data.features.maxPairs === 1 ? "pair" : "pairs"}.{" "}
          {data.features.maxItemsPerSync == null ? "Unlimited items per sync." : `${data.features.maxItemsPerSync} items per sync.`}{" "}
          {data.features.exclusions ? "Skip price and skip inventory." : "Field exclusions require Pro."}{" "}
          {data.features.snapshots ? "Rollback snapshots." : "Rollback snapshots require Pro."}{" "}
          {data.features.schedule ? "Daily sync." : "Daily sync requires Pro."}{" "}
          {data.features.summaries ? "Webhook summaries." : "Webhook summaries require Agency."}
        </s-paragraph>
      </s-section>
      <s-section heading="Help">
        <s-stack direction="block" gap="base">
          <s-link href="/privacy" target="_top">
            Privacy policy
          </s-link>
          <s-link href="/support" target="_top">
            Support
          </s-link>
          <s-paragraph>{SUPPORT_EMAIL}</s-paragraph>
        </s-stack>
      </s-section>
    </s-page>
  );
}
