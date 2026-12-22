import type { MetaFunction } from "@remix-run/node";
import { privacySections, SUPPORT_EMAIL } from "../lib/copy";
import { PublicPage } from "../components/PublicPage";

export const meta: MetaFunction = () => [{ title: "Privacy policy · StageSync" }];

export default function Privacy() {
  return (
    <PublicPage
      title="StageSync privacy policy"
      lede={`StageSync copies catalog content between stores you connect. It does not request or store customer or order data. Contact ${SUPPORT_EMAIL}.`}
      sections={privacySections}
    />
  );
}
