export const SUPPORT_EMAIL = "linewire@mail.grokbot.com";

export const privacySections: Array<{ heading: string; paragraphs: string[] }> = [
  {
    heading: "What StageSync does",
    paragraphs: [
      "StageSync copies products, collections, navigation menus, pages, blogs, articles, metaobject definitions, metaobject entries, and URL redirects from one Shopify store to another store that you also connect.",
      "The copy is idempotent: later runs match existing records by handle, SKU, or path and update them instead of creating duplicates.",
    ],
  },
  {
    heading: "Customer and order data",
    paragraphs: [
      "StageSync does not request access to customers, orders, draft orders, checkout, fulfillment, or payment data. It does not store customer profiles, order history, or buyer contact details.",
      "Mandatory Shopify privacy webhooks for customer data requests and customer redaction are acknowledged. Because no customer records are held, those requests delete nothing.",
    ],
  },
  {
    heading: "Themes",
    paragraphs: [
      "StageSync does not request write_themes or read_themes. It does not read or edit theme code. Shopify's own theme export remains the way to move a theme.",
    ],
  },
  {
    heading: "Data we store",
    paragraphs: [
      "We store the shop domain, the app subscription plan reported by Shopify, offline access tokens required to call the Admin API for the resources above, pairing-code hashes, sync configuration, sync run logs, and JSON snapshots of destination collections, menus, and redirects taken before a push.",
      "Shopify's session storage may include the logged-in staff member's name and email so the embedded app can authenticate. That is staff account data from Shopify, not customer data.",
      "Pairing codes are six digits, expire after 15 minutes, work once, and are stored only as an HMAC.",
    ],
  },
  {
    heading: "Deletion",
    paragraphs: [
      "When the app is uninstalled we delete access tokens and pause scheduled syncs. When Shopify sends the shop redaction webhook we delete the shop, its pairs, run history, snapshots, and pairing codes.",
    ],
  },
  {
    heading: "Contact",
    paragraphs: [`Questions about privacy: ${SUPPORT_EMAIL}.`],
  },
];

export const supportSections: Array<{ heading: string; paragraphs: string[] }> = [
  {
    heading: "Contact",
    paragraphs: [
      `Email ${SUPPORT_EMAIL}. Include the myshopify.com domains, the store pair id, and the sync run id if you have them. Do not send customer lists or order exports.`,
    ],
  },
  {
    heading: "What we can help with",
    paragraphs: [
      "Pairing two stores, dry-run results, the free plan's 10-item limit, skipped fields, rollback snapshots, and daily sync schedules.",
      "Agency stores can also send each finished sync to an https Slack or webhook URL configured inside the app.",
    ],
  },
];
