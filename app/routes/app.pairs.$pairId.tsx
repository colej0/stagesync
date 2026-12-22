import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { redirect } from "@remix-run/node";
import { Form, useActionData, useLoaderData, useNavigation } from "@remix-run/react";
import { configFromForm } from "../lib/config";
import { connectionHealth } from "../lib/health";
import { featuresFor, effectivePlan, managedPricingUrl } from "../lib/plans";
import type { ExecutionResult } from "../lib/runner";
import prisma from "../db.server";
import { checked, Notice, statusLabel, UpgradeLink } from "../components/embedded";
import {
  disconnectPair,
  loadPair,
  rollbackPair,
  runDryRun,
  savePairConfig,
  savePairSchedule,
  savePairWebhook,
  startSync,
} from "../services/orchestrator.server";
import { readResourceConfig } from "../services/pairing-repo.server";
import { actionFailure, requireAdmin } from "../services/request.server";
import { offlineSessionShops } from "../services/shops.server";

const RESOURCES = [
  ["products", "Products"],
  ["collections", "Collections (manual and smart)"],
  ["menus", "Navigation menus, up to 3 levels"],
  ["pages", "Pages"],
  ["blogs", "Blogs and articles"],
  ["metaobjects", "Metaobject definitions and entries"],
  ["redirects", "URL redirects"],
] as const;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await requireAdmin(request);
  const pair = await loadPair(params.pairId || "", session.shop);
  const sessions = await offlineSessionShops([pair.sourceShop.domain, pair.destinationShop.domain]);
  const plan = effectivePlan(pair.sourceShop.plan, pair.destinationShop.plan);
  const features = featuresFor(plan);
  const health = connectionHealth({
    status: pair.status,
    sourceUninstalled: Boolean(pair.sourceShop.uninstalledAt),
    destinationUninstalled: Boolean(pair.destinationShop.uninstalledAt),
    sourceSession: sessions.has(pair.sourceShop.domain),
    destinationSession: sessions.has(pair.destinationShop.domain),
  });
  const snapshot = await prisma.safetySnapshot.findFirst({
    where: { storePairId: pair.id, restoredAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true },
  });
  return {
    id: pair.id,
    status: pair.status,
    source: pair.sourceShop.domain,
    destination: pair.destinationShop.domain,
    plan,
    features,
    health,
    config: readResourceConfig(pair.resourceConfig),
    scheduleEnabled: pair.scheduleEnabled,
    scheduleHourUtc: pair.scheduleHourUtc,
    webhookUrl: pair.webhookUrl || "",
    lastSyncAt: pair.lastSyncAt?.toISOString() ?? null,
    canRollback: Boolean(snapshot) && features.snapshots,
    snapshotAt: snapshot?.createdAt.toISOString() ?? null,
    pricingUrl: managedPricingUrl(session.shop, process.env.SHOPIFY_APP_HANDLE || ""),
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const pairId = params.pairId || "";
  try {
    const { session } = await requireAdmin(request);
    const form = await request.formData();
    const intent = String(form.get("intent") || "");
    if (intent === "save-config") {
      await savePairConfig(pairId, session.shop, configFromForm(form));
      return { ok: true, error: null as string | null, preview: null };
    }
    if (intent === "dry-run") {
      const result = await runDryRun(pairId, session.shop);
      return { ok: true, error: null as string | null, preview: presentPreview(result.result) };
    }
    if (intent === "sync") {
      const started = await startSync(pairId, session.shop);
      return redirect(`/app/history/${started.runId}`);
    }
    if (intent === "rollback") {
      const started = await rollbackPair(pairId, session.shop);
      return redirect(`/app/history/${started.runId}`);
    }
    if (intent === "schedule") {
      const enabled = form.get("scheduleEnabled") === "on" || form.get("scheduleEnabled") === "true";
      await savePairSchedule(pairId, session.shop, enabled, form.get("scheduleHourUtc"));
      return { ok: true, error: null as string | null, preview: null };
    }
    if (intent === "webhook") {
      await savePairWebhook(pairId, session.shop, String(form.get("webhookUrl") || ""));
      return { ok: true, error: null as string | null, preview: null };
    }
    if (intent === "disconnect") {
      await disconnectPair(pairId, session.shop);
      return redirect("/app/pairs");
    }
    return { ok: false, error: "Unknown action.", preview: null };
  } catch (error) {
    return { ok: false, preview: null, ...actionFailure(error) };
  }
};

export default function PairDetail() {
  const pair = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const pending = useNavigation().formData?.get("intent");
  const hours = Array.from({ length: 24 }, (_, hour) => hour);
  const error = actionData && "error" in actionData ? actionData.error : null;
  const preview = actionData && "preview" in actionData ? actionData.preview : null;

  return (
    <s-page heading={`${pair.source} → ${pair.destination}`}>
      <s-section heading="Connection">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Status {pair.status}. Effective plan {pair.plan}. {pair.health.detail}
          </s-paragraph>
          <s-paragraph>Last sync: {pair.lastSyncAt ? pair.lastSyncAt.replace("T", " ").slice(0, 16) + " UTC" : "Never"}.</s-paragraph>
          {pair.features.maxItemsPerSync != null ? (
            <s-paragraph>
              Free syncs stop before writing when more than {pair.features.maxItemsPerSync} items would be created or updated. Unchanged items do not count.
            </s-paragraph>
          ) : null}
          <UpgradeLink href={pair.pricingUrl} />
          {error ? <Notice tone="critical" heading="Could not finish">{error}</Notice> : null}
          {actionData && "ok" in actionData && actionData.ok && !preview ? <Notice tone="success">Saved.</Notice> : null}
        </s-stack>
      </s-section>

      <s-section heading="What to copy">
        <Form method="post">
          <input type="hidden" name="intent" value="save-config" />
          <s-stack direction="block" gap="base">
            {RESOURCES.map(([name, label]) => (
              <s-checkbox key={name} label={label} name={name} defaultChecked={checked(pair.config[name])} />
            ))}
            <s-checkbox
              label="Skip price"
              name="skipPrice"
              details="Pro and Agency. Keep the destination price and compare-at price."
              defaultChecked={checked(pair.config.skipPrice)}
            />
            <s-checkbox
              label="Skip inventory"
              name="skipInventory"
              details="Pro and Agency. Do not write inventory quantities."
              defaultChecked={checked(pair.config.skipInventory)}
            />
            <s-button type="submit" variant="primary" loading={pending === "save-config" ? true : undefined}>
              Save selection
            </s-button>
          </s-stack>
        </Form>
      </s-section>

      <s-section heading="Dry-run">
        <Form method="post">
          <s-stack direction="block" gap="base">
            <input type="hidden" name="intent" value="dry-run" />
            <s-paragraph>Compare the stores and list creates, updates, and unchanged records. Nothing is written.</s-paragraph>
            <s-button type="submit" loading={pending === "dry-run" ? true : undefined}>
              Preview diff
            </s-button>
          </s-stack>
        </Form>
        {preview ? <Preview preview={preview} /> : null}
      </s-section>

      <s-section heading="Sync">
        <Form method="post">
          <s-stack direction="block" gap="base">
            <input type="hidden" name="intent" value="sync" />
            <s-paragraph>
              Matching uses handle, SKU, or path, so a second run updates the same records. Definitions are copied before entries, products before collections, and menus after pages.
            </s-paragraph>
            <s-button type="submit" variant="primary" loading={pending === "sync" ? true : undefined}>
              Run sync
            </s-button>
          </s-stack>
        </Form>
      </s-section>

      <s-section heading="Rollback">
        {pair.features.snapshots ? (
          <Form method="post">
            <s-stack direction="block" gap="base">
              <input type="hidden" name="intent" value="rollback" />
              <s-paragraph>
                {pair.canRollback
                  ? `A snapshot from ${pair.snapshotAt?.replace("T", " ").slice(0, 16)} UTC can restore destination collections, menus, and redirects. Products are not rolled back.`
                  : "The next Pro or Agency sync that changes collections, menus, or redirects saves a snapshot first."}
              </s-paragraph>
              <s-button type="submit" disabled={pair.canRollback ? undefined : true} loading={pending === "rollback" ? true : undefined}>
                Restore snapshot
              </s-button>
            </s-stack>
          </Form>
        ) : (
          <s-paragraph>Rollback snapshots are included with Pro and Agency.</s-paragraph>
        )}
      </s-section>

      <s-section heading="Daily sync">
        {pair.features.schedule ? (
          <Form method="post">
            <s-stack direction="block" gap="base">
              <input type="hidden" name="intent" value="schedule" />
              <s-checkbox label="Run this pair once a day" name="scheduleEnabled" defaultChecked={checked(pair.scheduleEnabled)} />
              <s-select label="Hour (UTC)" name="scheduleHourUtc" value={String(pair.scheduleHourUtc)}>
                {hours.map((hour) => (
                  <option key={hour} value={String(hour)}>
                    {hour.toString().padStart(2, "0")}:00 UTC
                  </option>
                ))}
              </s-select>
              <s-button type="submit" loading={pending === "schedule" ? true : undefined}>
                Save schedule
              </s-button>
            </s-stack>
          </Form>
        ) : (
          <s-paragraph>Daily sync is included with Pro and Agency.</s-paragraph>
        )}
      </s-section>

      <s-section heading="Run summary webhook">
        {pair.features.summaries ? (
          <Form method="post">
            <s-stack direction="block" gap="base">
              <input type="hidden" name="intent" value="webhook" />
              <s-text-field
                label="HTTPS Slack or webhook URL"
                name="webhookUrl"
                details="Leave blank to stop summaries. Private and link-local addresses are rejected."
                defaultValue={pair.webhookUrl}
              />
              <s-button type="submit" loading={pending === "webhook" ? true : undefined}>
                Save webhook
              </s-button>
            </s-stack>
          </Form>
        ) : (
          <s-paragraph>Slack and webhook summaries are included with Agency.</s-paragraph>
        )}
      </s-section>

      <s-section heading="Disconnect">
        <Form method="post">
          <s-stack direction="block" gap="base">
            <input type="hidden" name="intent" value="disconnect" />
            <s-paragraph>Disconnect stops scheduled syncs. Run history stays available.</s-paragraph>
            <s-button type="submit" tone="critical" loading={pending === "disconnect" ? true : undefined}>
              Disconnect pair
            </s-button>
          </s-stack>
        </Form>
      </s-section>
    </s-page>
  );
}

function Preview({ preview }: { preview: PreviewView }) {
  return (
    <s-stack direction="block" gap="base">
      <s-paragraph>
        {preview.summary.created} create, {preview.summary.updated} update, {preview.summary.unchanged} unchanged.
        {preview.summary.warning ? ` ${preview.summary.warning}` : ""}
        {preview.summary.message ? ` ${preview.summary.message}` : ""}
      </s-paragraph>
      <s-table>
        <s-table-header-row>
          <s-table-header listSlot="primary">Item</s-table-header>
          <s-table-header>Type</s-table-header>
          <s-table-header>Result</s-table-header>
        </s-table-header-row>
        <s-table-body>
          {preview.items.map((item) => (
            <s-table-row key={`${item.type}:${item.match}`}>
              <s-table-cell>{item.title}</s-table-cell>
              <s-table-cell>{item.type}</s-table-cell>
              <s-table-cell>
                {statusLabel(item.status)}
                {item.error ? ` — ${item.error}` : ""}
              </s-table-cell>
            </s-table-row>
          ))}
        </s-table-body>
      </s-table>
      {preview.truncated ? <s-paragraph>Showing the first 200 rows. The full count is in the summary above.</s-paragraph> : null}
    </s-stack>
  );
}

interface PreviewView {
  summary: ExecutionResult["summary"];
  items: Array<{ type: string; title: string; status: string; match: string; error: string | null }>;
  truncated: boolean;
}

function presentPreview(result: ExecutionResult): PreviewView {
  return {
    summary: result.summary,
    truncated: result.items.length > 200,
    items: result.items.slice(0, 200).map((item) => ({
      type: item.type,
      title: item.title,
      status: item.status,
      match: item.sourceMatchKey,
      error: item.error,
    })),
  };
}
