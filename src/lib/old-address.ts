/**
 * Sends visitors from retired hostnames (such as the old workers.dev address)
 * to the current SITE_URL.
 */

const CACHE_CONTROL = 'public, max-age=3600';

export function oldAddressRedirect(
  request: Request,
  env: { SITE_URL?: string; OLD_HOSTS?: string },
): Response | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return null;
  }

  const oldHosts = (env.OLD_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  if (oldHosts.length === 0) {
    return null;
  }

  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  // Exact match so Preview URLs like abc123-clavis.clavis-548.workers.dev are not redirected.
  if (!oldHosts.includes(host)) {
    return null;
  }

  // /api stays on the old host so the Telegram webhook (Telegram does not follow
  // redirects) and pages already open keep working.
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    return null;
  }

  if (!env.SITE_URL) {
    return null;
  }
  let target: URL;
  try {
    target = new URL(env.SITE_URL);
  } catch {
    return null;
  }
  if (target.protocol !== 'https:' || target.hostname.toLowerCase() === host) {
    return null;
  }

  // Concatenate origin and pathname directly so paths like //evil.com/x cannot
  // escape to another host the way new URL(path, base) would.
  const location = `${target.origin}${url.pathname}${url.search}`;
  return new Response(null, {
    status: 301,
    headers: {
      Location: location,
      // Short cache lifetime so a misconfiguration is not remembered for long.
      'Cache-Control': CACHE_CONTROL,
    },
  });
}
