/**
 * Cache purge, and nothing else.
 *
 * ⛔ The API token is scoped to **Cache Purge on one zone**. If this file is
 * ever wrong, or the token ever leaks, the worst available outcome is that
 * somebody clears my cache.
 */

/** Cloudflare accepts at most 30 URLs per purge call on the free plan. */
export const PURGE_BATCH_SIZE = 30;

export interface PurgeResult {
  attempted: number;
  purged: number;
  failures: string[];
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface CloudflareConfig {
  zoneId: string;
  apiToken: string;
}

export function cloudflareConfig(
  env: Record<string, string | undefined> = process.env,
): CloudflareConfig | null {
  const zoneId = env.CLOUDFLARE_ZONE_ID;
  const apiToken = env.CLOUDFLARE_API_TOKEN;
  if (!zoneId || !apiToken) return null;
  return { zoneId, apiToken };
}

/**
 * ⭐ NEVER THROWS, and that is a deliberate decision rather than laziness.
 *
 * The post is already committed by the time this runs. A purge that fails means
 * the edge serves stale HTML for up to one hour; a purge that THREW would
 * unwind the caller and make it look as though publishing had failed, so I
 * would press Publish again on a post that is already live.
 *
 * Losing an hour of freshness is recoverable. Losing the author's confidence
 * that Publish worked is how a post gets published four times.
 */
export async function purgeCloudflare(
  urls: string[],
  options: {
    config?: CloudflareConfig | null;
    fetchImpl?: typeof fetch;
    onError?: (message: string) => void;
  } = {},
): Promise<PurgeResult> {
  const config = options.config === undefined ? cloudflareConfig() : options.config;
  const result: PurgeResult = { attempted: urls.length, purged: 0, failures: [] };

  if (urls.length === 0) return result;

  if (!config) {
    // ⚠️ Said out loud. In development there is no token and no edge cache, and
    // a silent no-op here would look identical to a purge that worked - which
    // is how I would find out it never worked in production.
    result.failures.push('no Cloudflare credentials configured - nothing was purged');
    options.onError?.(result.failures[0]!);
    return result;
  }

  const doFetch = options.fetchImpl ?? fetch;

  for (const batch of chunk(urls, PURGE_BATCH_SIZE)) {
    try {
      const response = await doFetch(
        `https://api.cloudflare.com/client/v4/zones/${config.zoneId}/purge_cache`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${config.apiToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ files: batch }),
        },
      );

      if (!response.ok) {
        result.failures.push(`purge returned ${response.status} for ${batch.length} URLs`);
        continue;
      }
      result.purged += batch.length;
    } catch (error) {
      result.failures.push(error instanceof Error ? error.message : String(error));
    }
  }

  for (const failure of result.failures) options.onError?.(failure);
  return result;
}
