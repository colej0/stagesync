# StageSync

StageSync is an embedded Shopify app that copies catalog content from a source store to a destination store. A dry-run shows what would change. A sync matches existing records by handle, SKU, or path and updates them instead of creating duplicates.

It does not read or store customers, orders, checkout, or theme code.

## Plans

Billing is Shopify managed pricing. Name the paid plans **Pro** and **Agency** in the Partner Dashboard (handles `pro` and `agency` also work). A subscription Shopify reports as active, including a trial, is the paid plan. An empty or inactive subscription is Free.

| Plan | Price | Store pairs | Items per sync | Also included |
| --- | --- | --- | --- | --- |
| Free | $0 | 1 | 10 creates and updates | Unlimited dry-runs, manual runs |
| Pro | $29/mo or $290/yr, 7-day trial | 1 | Unlimited | Skip price, skip inventory, rollback snapshots, daily sync |
| Agency | $59/mo or $590/yr, 7-day trial | 5 | Unlimited | Everything in Pro, priority queue, HTTPS Slack or webhook summaries |

The free cap counts creates and updates across every selected resource type. Unchanged records do not count. If a run would change more than 10 items, StageSync blocks the whole sync and writes nothing. Dry-runs stay unlimited.

A store pair uses the higher plan of the two shops. Each shop still has its own pair limit.

Upgrade links open Shopify's hosted pricing page:

`https://admin.shopify.com/store/${shopSlug}/charges/${SHOPIFY_APP_HANDLE}/pricing_plans`

The active plan is read from `currentAppInstallation.activeSubscriptions` and from the `app_subscriptions/update` webhook.

## What a sync copies

In this order: metaobject definitions, metaobject entries, products, collections (manual and smart), pages, blogs, articles, navigation menus (three levels), and URL redirects.

Menus remap internal links to the destination record with the same handle. Collections are updated by replacing their sources. A collection that uses a condition or source StageSync cannot represent is left unchanged. Reference metafields and metafields in the `shopify` namespace are skipped.

Pro and Agency can skip price and inventory. Inventory writes use the destination's first active location.

Before a Pro or Agency sync changes collections, menus, or redirects, StageSync stores a snapshot of those destination records. Restore puts that snapshot back. Products are not rolled back.

## App Store checklist

- Embedded app, App Bridge loaded from `https://cdn.shopify.com/shopifycloud/app-bridge.js`, Polaris web components from `https://cdn.shopify.com/shopifycloud/polaris-2.js`.
- Admin API version `2026-10`.
- Scopes: `write_products`, `write_online_store_navigation`, `write_content`, `write_metaobject_definitions`, `write_metaobjects`.
- No Protected Customer Data scopes and no theme scopes.
- Mandatory webhooks, HMAC-SHA256 verified: `customers/data_request`, `customers/redact`, `shop/redact`, `app/uninstalled`, `app/scopes_update`, `app_subscriptions/update`. Invalid HMAC returns 401.
- Public pages: `GET /health`, `GET /privacy`, `GET /support` (`linewire@mail.grokbot.com`).
- `POST /internal/cron/sync` runs due daily syncs. It requires `CRON_SECRET`, `x-stagesync-cron-timestamp`, and `x-stagesync-cron-signature` (HMAC-SHA256 of `${timestamp}.${body}`, five-minute window).

## Local development

Requirements: Node.js 22, a PostgreSQL database, and the Shopify CLI.

```bash
cp .env.example .env
npm install
npx prisma migrate deploy
npm run dev
```

`npm run dev` runs `shopify app dev`. Put the app's client id in `shopify.app.toml` and the client secret in `.env`. The CLI updates the example application URL during development.

Pairing: open StageSync on the source store and generate a 6-digit code. Open StageSync on the destination store and enter it within 15 minutes. The code is stored only as an HMAC, works once, and both stores must have an offline session.

## Environment

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `SHOPIFY_API_KEY` | App client id |
| `SHOPIFY_API_SECRET` | App client secret. Also the pepper for pairing codes |
| `SHOPIFY_APP_URL` | Public URL with no trailing slash |
| `SCOPES` | The scope list above |
| `SHOPIFY_APP_HANDLE` | App handle used in the managed pricing URL |
| `CRON_SECRET` | Shared secret for the hourly cron caller |

## Render

`render.yaml` defines a PostgreSQL database, a Node 22 web service, and an hourly cron service. The web service build is `npm ci --include=dev && npm run build`. Start is `npm start`, which runs `prisma migrate deploy` and then `remix-serve`. The health check is `/health`.

Set `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL`, and `SHOPIFY_APP_HANDLE` in the Render dashboard. `CRON_SECRET` is generated for the web service and copied to the cron service. The cron command is `node scripts/trigger-cron.mjs`.

Point the Partner Dashboard app URL and the redirect URLs in `shopify.app.toml` at the Render service before `shopify app deploy`.

## Scripts

- `npm run dev` — Shopify CLI dev server
- `npm run typecheck` — Prisma client and TypeScript
- `npm test` — Vitest
- `npm run build` — Prisma client and Remix production build
- `npm start` — migrate, then serve the build

## Privacy

StageSync stores shop domains, the plan reported by Shopify, offline access tokens, pairing-code hashes, sync configuration, run logs, and JSON snapshots of destination collections, menus, and redirects. Shopify's session row can include the staff member's name and email. That is staff authentication data, not customer data. `shop/redact` deletes the shop and its pairs, runs, snapshots, and codes.
