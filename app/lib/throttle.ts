export interface ThrottleStatus {
  maximumAvailable: number;
  currentlyAvailable: number;
  restoreRate: number;
}

export interface GraphqlResponse {
  data?: Record<string, unknown>;
  errors?: Array<{ message: string; extensions?: { code?: string } }>;
  extensions?: { cost?: { throttleStatus?: ThrottleStatus } };
}

export interface AdminGraphql {
  graphql(query: string, options?: { variables?: Record<string, unknown> }): Promise<GraphqlResponse>;
}

export function computeBackoffMs(status: ThrottleStatus | undefined, attempt: number, throttled: boolean): number {
  if (!throttled && (!status || status.currentlyAvailable > Math.min(200, status.maximumAvailable * 0.2))) return 0;
  if (status && status.restoreRate > 0) {
    const target = Math.min(status.maximumAvailable, Math.max(200, status.maximumAvailable * 0.4));
    const deficit = Math.max(0, target - status.currentlyAvailable);
    const paced = Math.ceil((deficit / status.restoreRate) * 1000);
    return Math.min(20_000, Math.max(throttled ? 250 : 0, paced));
  }
  return Math.min(20_000, 500 * 2 ** attempt);
}

const MAX_ATTEMPTS = 5;

export function createThrottledClient(inner: AdminGraphql, sleep: (ms: number) => Promise<void>): AdminGraphql {
  return {
    async graphql(query, options) {
      let attempt = 0;
      while (true) {
        const result = await inner.graphql(query, options);
        const throttled = (result.errors ?? []).some((error) => error.extensions?.code === "THROTTLED");
        const status = result.extensions?.cost?.throttleStatus;
        if (!throttled) {
          const pace = computeBackoffMs(status, attempt, false);
          if (pace > 0) await sleep(pace);
          return result;
        }
        if (attempt >= MAX_ATTEMPTS - 1) return result;
        await sleep(computeBackoffMs(status, attempt, true));
        attempt += 1;
      }
    },
  };
}

export function graphqlError(result: GraphqlResponse, label: string): string | null {
  if (!result.errors?.length) return null;
  const throttled = result.errors.some((error) => error.extensions?.code === "THROTTLED");
  if (throttled) return `${label} was throttled by Shopify after retries.`;
  return `${label}: ${result.errors.map((error) => error.message).join("; ")}`;
}

export function userError(payload: { userErrors?: Array<{ message: string }> } | null | undefined, label: string): string | null {
  const errors = payload?.userErrors ?? [];
  if (!errors.length) return null;
  return `${label}: ${errors.map((error) => error.message).join("; ")}`;
}
