import type { HeadersFunction, LoaderFunctionArgs } from "@remix-run/node";
import { Outlet, useNavigate, useRouteError } from "@remix-run/react";
import { boundary } from "@shopify/shopify-app-remix/server";
import { useEffect } from "react";
import { requireAdmin } from "../services/request.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await requireAdmin(request);
  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function AppLayout() {
  // App Bridge is loaded once, from app/root.tsx (with the shopify-api-key meta tag).
  // @shopify/shopify-app-remix's <AppProvider> can't be used here: it needs the optional
  // @shopify/polaris peer (not installed) and would inject a second app-bridge.js. So we
  // reproduce the one piece of it this app needs: route App Bridge's shopify:navigate
  // events (fired by <s-app-nav> links) through Remix client-side navigation, which keeps
  // the embedded session token on the request.
  const navigate = useNavigate();
  useEffect(() => {
    const handleNavigate = (event: Event) => {
      const href = (event.target as HTMLElement | null)?.getAttribute("href");
      if (href) navigate(href);
    };
    addEventListener("shopify:navigate", handleNavigate);
    return () => removeEventListener("shopify:navigate", handleNavigate);
  }, [navigate]);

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
