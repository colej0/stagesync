import { createThrottledClient, type AdminGraphql, type GraphqlResponse } from "../lib/throttle";

export type { AdminGraphql, GraphqlResponse };

type RemixAdmin = {
  graphql: (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response>;
};

export function toAdminClient(admin: RemixAdmin): AdminGraphql {
  return {
    async graphql(query, options) {
      const response = await admin.graphql(query, options);
      return (await response.json()) as GraphqlResponse;
    },
  };
}

export function throttledAdmin(admin: AdminGraphql, sleep?: (ms: number) => Promise<void>): AdminGraphql {
  return createThrottledClient(admin, sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))));
}
