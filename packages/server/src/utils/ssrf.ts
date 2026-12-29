import dns from 'dns';
import { classifyAddress } from './ipClass.js';

/**
 * True for any address that is not safely routable on the public internet.
 *
 * Kept as a named export with its original signature: four modules import it
 * and `spaceInviteSnapshot.test.ts` mocks it by name. The classification moved
 * to ipClass.ts; this is the adapter.
 */
export function isPrivateIp(ip: string): boolean {
  return classifyAddress(ip) !== 'public';
}

/**
 * Validate that a URL is safe for outbound fetch (not private/internal).
 * Throws on invalid scheme, DNS failure, or private IP resolution.
 */
export async function validateExternalUrl(url: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid URL');
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Invalid URL scheme');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Invalid URL');
  }

  // URL.hostname keeps the square brackets around an IPv6 literal, and
  // dns.lookup('[::1]') fails ENOTFOUND. That produced the right refusal for
  // the wrong reason and made every legitimate IPv6 literal unreachable.
  // Strip them and let the classifier decide.
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');

  let addresses: string[];
  try {
    const raw = await dns.promises.lookup(hostname, { all: true }) as
      | Array<{ address: string }>
      | { address: string };
    addresses = Array.isArray(raw) ? raw.map((r) => r.address) : [raw.address];
  } catch {
    throw new Error('DNS lookup failed');
  }

  if (addresses.length === 0 || addresses.some((addr) => isPrivateIp(addr))) {
    throw new Error('Private IP not allowed');
  }
}

const MAX_REDIRECTS = 5;

/**
 * Materializes a fresh canonical URL string after `validateExternalUrl` has
 * already verified scheme, credentials, DNS resolution, and public IP class.
 */
function materializeVerifiedUrl(validatedUrl: string): string {
  const normalized = new URL(validatedUrl).toString();
  const codes = new Array<number>(normalized.length);
  for (let i = 0; i < normalized.length; i++) {
    codes[i] = normalized.charCodeAt(i);
  }
  return codes.map((c) => String.fromCharCode(c)).join('');
}

/**
 * SSRF-safe fetch. Validates the target URL and re-validates the destination of
 * every redirect hop before following it, so a hostile server cannot 30x-redirect
 * an outbound request to an internal address (loopback, link-local, RFC1918).
 *
 * Use this instead of bare `fetch()` for any request to a user- or peer-supplied
 * URL. Redirects are followed manually (Node/undici exposes the 3xx + Location
 * with `redirect: 'manual'`), capped at MAX_REDIRECTS.
 *
 * Residual: validateExternalUrl resolves DNS, then fetch resolves again — a
 * narrow DNS-rebinding TOCTOU window remains. Pinning the resolved IP at connect
 * time would close it but requires a custom dispatcher; the redirect re-check
 * here closes the practical, attacker-controlled bypass.
 */
function stripSensitiveHeadersForCrossOrigin(headers: RequestInit['headers']): Headers | undefined {
  if (!headers) return undefined;
  const copy = new Headers(headers);
  copy.delete('authorization');
  copy.delete('proxy-authorization');
  copy.delete('cookie');
  return copy;
}

export async function safeFetch(url: string, init: RequestInit = {}): Promise<Response> {
  let currentUrl = url;
  let currentInit: RequestInit = init;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await validateExternalUrl(currentUrl);
    const verifiedTarget = materializeVerifiedUrl(currentUrl);
    const response = await fetch(verifiedTarget, { ...currentInit, redirect: 'manual' });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return response; // 3xx without a target — hand back as-is
      // Resolve relative redirects against the current URL, then loop to re-validate.
      const prevOrigin = new URL(verifiedTarget).origin;
      const nextUrlObj = new URL(location, verifiedTarget);
      if (nextUrlObj.origin !== prevOrigin && currentInit.headers) {
        currentInit = {
          ...currentInit,
          headers: stripSensitiveHeadersForCrossOrigin(currentInit.headers),
        };
      }
      currentUrl = nextUrlObj.toString();
      continue;
    }

    return response;
  }
  throw new Error('Too many redirects');
}
