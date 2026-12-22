import type { MetaFunction } from "@remix-run/node";
import { PublicPage } from "../components/PublicPage";
import { SUPPORT_EMAIL, supportSections } from "../lib/copy";

export const meta: MetaFunction = () => [{ title: "Support · StageSync" }];

export default function Support() {
  return (
    <PublicPage
      title="StageSync support"
      lede={`Email ${SUPPORT_EMAIL} and we will help with pairing, dry-runs, plan limits, and scheduled syncs.`}
      sections={supportSections}
    />
  );
}
