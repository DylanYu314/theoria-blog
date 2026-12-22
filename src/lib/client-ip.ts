/**
 * ⭐ Who is calling, seen through two proxies.
 *
 * ⛔ NEVER the socket address. Behind Caddy every request arrives from Caddy,
 * so limiting on the socket puts every visitor in one bucket: the first noisy
 * caller locks out everybody. That is a denial of service implemented as a
 * defence against one, and it is the mistake this file exists to prevent.
 *
 * The chain here is Cloudflare → Caddy → this app, so there are two headers:
 *
 *   CF-Connecting-IP   set by Cloudflare, overwriting anything the client sent
 *   X-Forwarded-For    left-most entry is the original client
 *
 * ⚠️ Both are attacker-controlled in principle - a header is just a header. What
 * makes them trustworthy HERE is my server's firewall: the origin accepts
 * connections on 80/443 only from Cloudflare's published ranges, so nothing can
 * reach this app without passing through the proxy that overwrites them.
 *
 * ⭐ That is a real dependency on something outside this code.
 * If the firewall ever comes off, this becomes trivially evadable - and nothing
 * here would report it.
 */

export const UNKNOWN_CLIENT = 'unknown';

export function clientIp(headers: Headers): string {
  const cloudflare = headers.get('cf-connecting-ip')?.trim();
  if (cloudflare) return cloudflare;

  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    // Left-most is the original client; everything after it is a proxy it
    // passed through. Taking the right-most would bucket everyone under Caddy.
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }

  /**
   * ⚠️ Deliberately a constant, not the socket address.
   *
   * In production this is unreachable - Caddy always sets X-Forwarded-For. If
   * it ever happens, every such caller shares one bucket, which is strict
   * rather than permissive: the failure is that a legitimate user might be
   * limited, not that an attacker is not.
   */
  return UNKNOWN_CLIENT;
}
