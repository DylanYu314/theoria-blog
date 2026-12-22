import { BlockList, isIP } from 'node:net';

/**
 * ⭐ #245, §2.4. The addresses the server must never be talked into connecting to,
 * because the url it fetches is one I typed — and a url is a way to make the
 * container request the droplet's private network, the box MiO lives on.
 *
 * ⛔ Through Node's `net.BlockList`, not regexes over strings. `127.1`, `0x7f.1`,
 * `[::ffff:127.0.0.1]` and `2130706433` are all loopback; a pattern written for
 * `127.0.0.1` sees none of them. These are checked as ADDRESSES, after resolution.
 *
 * ⚠️ Measured: BlockList checks an IPv4-mapped IPv6 address (`::ffff:127.0.0.1`)
 * against the IPv4 rules by itself. The NAT64 and 6to4 prefixes, which embed an
 * IPv4 address a different way, are blocked whole below.
 */

const FORBIDDEN: [string, number, 'ipv4' | 'ipv6', string][] = [
  ['0.0.0.0', 8, 'ipv4', 'this network'],
  ['10.0.0.0', 8, 'ipv4', 'private (RFC 1918)'],
  ['100.64.0.0', 10, 'ipv4', 'carrier-grade NAT'],
  ['127.0.0.0', 8, 'ipv4', 'loopback'],
  ['169.254.0.0', 16, 'ipv4', 'link-local — and the cloud metadata service'],
  ['172.16.0.0', 12, 'ipv4', 'private (RFC 1918)'],
  ['192.0.0.0', 24, 'ipv4', 'IETF protocol assignments'],
  ['192.0.2.0', 24, 'ipv4', 'documentation'],
  ['192.168.0.0', 16, 'ipv4', 'private (RFC 1918)'],
  ['198.18.0.0', 15, 'ipv4', 'benchmarking'],
  ['198.51.100.0', 24, 'ipv4', 'documentation'],
  ['203.0.113.0', 24, 'ipv4', 'documentation'],
  ['224.0.0.0', 4, 'ipv4', 'multicast'],
  ['240.0.0.0', 4, 'ipv4', 'reserved, and broadcast'],
  ['::', 128, 'ipv6', 'unspecified'],
  ['::1', 128, 'ipv6', 'loopback'],
  ['64:ff9b::', 96, 'ipv6', 'NAT64 — an IPv4 address in disguise'],
  ['64:ff9b:1::', 48, 'ipv6', 'local NAT64'],
  ['100::', 64, 'ipv6', 'discard'],
  ['2001::', 32, 'ipv6', 'Teredo — an IPv4 address in disguise'],
  ['2001:db8::', 32, 'ipv6', 'documentation'],
  ['2002::', 16, 'ipv6', '6to4 — an IPv4 address in disguise'],
  ['fc00::', 7, 'ipv6', 'unique local (ULA)'],
  ['fe80::', 10, 'ipv6', 'link-local'],
  ['ff00::', 8, 'ipv6', 'multicast'],
];

const blocked = new BlockList();
for (const [network, prefix, family] of FORBIDDEN) blocked.addSubnet(network, prefix, family);

/**
 * Why an address is forbidden, or null when it may be connected to.
 *
 * ⛔ Something that is not an address at all is FORBIDDEN, not allowed: this is a
 * guard, and the safe answer to input it does not understand is no.
 */
export function forbiddenReason(address: string): string | null {
  const family = isIP(address);
  if (family === 0) return 'not an IP address';
  const kind = family === 4 ? 'ipv4' : 'ipv6';
  if (!blocked.check(address, kind)) return null;
  for (const [network, prefix, fam, why] of FORBIDDEN) {
    const one = new BlockList();
    one.addSubnet(network, prefix, fam);
    if (one.check(address, kind)) return why;
  }
  return 'forbidden';
}
