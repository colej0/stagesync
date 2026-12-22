import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { Form, useActionData, useLoaderData } from "@remix-run/react";
import { login } from "../../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const errors = await login(request);
  return { errors };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const errors = await login(request);
  return { errors };
};

export default function AuthLogin() {
  const loaderData = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const shopError = actionData?.errors.shop || loaderData.errors.shop;

  return (
    <main className="public">
      <h1>Log in to StageSync</h1>
      <p className="lede">Enter the myshopify.com domain of the store where you want to open StageSync.</p>
      <Form method="post">
        <label htmlFor="shop">Shop domain</label>
        <input id="shop" name="shop" type="text" placeholder="store.myshopify.com" autoComplete="on" />
        {shopError === "MISSING_SHOP" ? <p>Enter a shop domain.</p> : null}
        {shopError === "INVALID_SHOP" ? <p>That shop domain is not valid.</p> : null}
        <button type="submit">Log in</button>
      </Form>
    </main>
  );
}
