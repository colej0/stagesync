import type { HeadersFunction, LoaderFunctionArgs } from "@remix-run/node";
import { Outlet, useRouteError } from "@remix-run/react";
import { boundary } from "@shopify/shopify-app-remix/server";
import { requireAdmin } from "../services/request.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await requireAdmin(request);
  return null;
};

export default function AppLayout() {
  return (
    <>
      <s-app-nav>
        <a href="/app" rel="home">
          Home
        </a>
        <a href="/app/pairs">Pairs</a>
        <a href="/app/history">History</a>
        <a href="/app/settings">Settings</a>
      </s-app-nav>
      <Outlet />
    </>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
