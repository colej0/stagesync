import type { ReactNode } from "react";

export function checked(value: boolean): true | undefined {
  return value ? true : undefined;
}

export function Notice({
  tone,
  heading,
  children,
}: {
  tone?: "info" | "success" | "warning" | "critical";
  heading?: string;
  children: ReactNode;
}) {
  return (
    <s-banner tone={tone} heading={heading}>
      {children}
    </s-banner>
  );
}

export function UpgradeLink({ href }: { href: string | null }) {
  if (!href) {
    return <s-paragraph>Set SHOPIFY_APP_HANDLE to open Shopify managed pricing.</s-paragraph>;
  }
  return (
    <s-link href={href} target="_top">
      View plans
    </s-link>
  );
}

const STATUS_LABEL: Record<string, string> = {
  create: "+ Create",
  update: "~ Update",
  unchanged: "= Unchanged",
  failed: "Failed",
};

export function statusLabel(status: string): string {
  return STATUS_LABEL[status] || status;
}
