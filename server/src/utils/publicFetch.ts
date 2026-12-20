import dns from 'dns';
import http from 'http';
import https from 'https';
import { BlockList, isIP, type LookupFunction } from 'net';

/**
 * For addresses that people give us (link previews, push endpoints): the server may only connect to
 * the public internet, never to itself or its own network. The check runs on the address actually
 * being connected to, so a public name that points at a private address is refused as well.
 */
const PRIVATE_V4 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  PRIVATE_V4.addSubnet(net, bits);

// All public IPv6 is in 2000::/3; inside it, ranges that tunnel to IPv4 or are reserved
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');
const RESERVED_V6 = new BlockList();
RESERVED_V6.addSubnet('2001::', 23, 'ipv6');
RESERVED_V6.addSubnet('2001:db8::', 32, 'ipv6');
RESERVED_V6.addSubnet('2002::', 16, 'ipv6');
RESERVED_V6.addSubnet('3fff::', 20, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !PRIVATE_V4.check(ip);
  return v === 6 && GLOBAL_V6.check(ip, 'ipv6') && !RESERVED_V6.check(ip, 'ipv6');
}

export class UnsafeUrlError extends Error {}

type Allowed = (ip: string) => boolean;

/** Throws for a URL whose host is written as a private address (Node skips `lookup` for those). */
export function assertPublicHost(url: URL, allowed: Allowed = isPublicAddress): void {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !allowed(host)) throw new UnsafeUrlError('Address is not public');
}

const lookupWith =
  (allowed: Allowed): LookupFunction =>
  (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (err, found) => {
      if (err) return callback(err, '', 0);
      if (!found.length || found.some((a) => !allowed(a.address)))
        return callback(new UnsafeUrlError('Address is not public'), '', 0);
      if (options.all) callback(null, found);
      else callback(null, found[0].address, found[0].family);
    });
  };

/** For libraries that make the request themselves (web-push). */
export const publicHttpsAgent = new https.Agent({ lookup: lookupWith(isPublicAddress) });

const TIMEOUT_MS = 5000;
const MAX_REDIRECTS = 5;
const MAX_BYTES = 1024 * 1024;

/** The first 1 MB of a web page, or null if it isn't a page. The time limit covers everything. */
export async function fetchPage(address: string, allowed: Allowed = isPublicAddress): Promise<string | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const lookup = lookupWith(allowed);
  let url = new URL(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UnsafeUrlError('Not a web address');
    assertPublicHost(url, allowed);
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      (url.protocol === 'https:' ? https : http)
        .get(
          url,
          {
            lookup,
            signal,
            agent: false, // own connection, so the address check can't be skipped by a reused one
            headers: {
              'User-Agent': 'Camp-Bot/1.0 (Link Preview)',
              Accept: 'text/html',
              'Accept-Encoding': 'identity',
            },
          },
          resolve
        )
        .on('error', reject);
    });
    res.on('error', () => {}); // dropped on purpose below; a failed read still throws in the loop
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.destroy();
      url = new URL(res.headers.location, url);
      continue;
    }
    if (status < 200 || status >= 300) {
      res.destroy();
      throw new Error(`Page answered ${status}`);
    }
    if (!res.headers['content-type']?.includes('text/html')) {
      res.destroy();
      return null;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res) {
      chunks.push(chunk as Buffer);
      size += (chunk as Buffer).length;
      if (size >= MAX_BYTES) break;
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  throw new Error('Too many redirects');
}
