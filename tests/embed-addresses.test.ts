import { describe, expect, it } from 'vitest';
import { forbiddenReason } from '../src/embeds/addresses';

/**
 * ⛔ #245. The SSRF address table, BOTH WAYS. A guard that refuses everything looks
 * like perfect security and is a broken feature; a guard that refuses the obvious
 * spelling of loopback and nothing else is the classic hole.
 */

const REFUSED: [string, string][] = [
  ['127.0.0.1', 'loopback'],
  ['127.255.255.254', 'loopback'],
  ['10.1.2.3', 'private'],
  ['172.16.0.1', 'private'],
  ['172.31.255.255', 'private'],
  ['192.168.1.1', 'private'],
  ['169.254.169.254', 'metadata'],
  ['100.64.0.1', 'carrier-grade'],
  ['100.127.255.255', 'carrier-grade'],
  ['0.0.0.0', 'this network'],
  ['224.0.0.1', 'multicast'],
  ['255.255.255.255', 'broadcast'],
  ['::1', 'loopback'],
  ['::', 'unspecified'],
  ['fd12:3456::1', 'unique local'],
  ['fe80::1', 'link-local'],
  // ⛔ IPv4 in disguise — each spelling of loopback or metadata through IPv6
  ['::ffff:127.0.0.1', 'loopback'],
  ['::ffff:169.254.169.254', 'metadata'],
  ['64:ff9b::7f00:1', 'NAT64'],
  ['2002:7f00:1::', '6to4'],
];

const ACCEPTED = [
  '8.8.8.8',
  '1.1.1.1',
  '172.15.255.255', // just below 172.16/12
  '172.32.0.0', // just above it
  '100.63.255.255', // just below CGNAT
  '100.128.0.0', // just above it
  '2606:4700:4700::1111',
  '2a00:1450:4009:81f::200e',
];

describe('refused', () => {
  it.each(REFUSED)('%s (%s)', (address, why) => {
    expect(forbiddenReason(address)).toMatch(new RegExp(why, 'i'));
  });

  /** ⛔ The safe answer to input a guard does not understand is no. */
  it.each(['localhost', '', '127.1', '0x7f000001', 'example.com'])('%j, which is not an address, is refused', (value) => {
    expect(forbiddenReason(value)).toBe('not an IP address');
  });
});

describe('accepted — or the feature does not work at all', () => {
  it.each(ACCEPTED)('%s', (address) => {
    expect(forbiddenReason(address)).toBeNull();
  });
});
