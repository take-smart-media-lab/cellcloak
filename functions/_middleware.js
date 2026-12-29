/**
 * CellCloak Canonical Domain Redirect Middleware (Cloudflare Pages Function)
 *
 * When env.CANONICAL_ORIGIN (e.g. "https://cellcloak.app") is configured:
 * - Redirects production pages.dev host ("cellcloak.pages.dev") GET/HEAD requests
 *   (excluding /api/*) with 301 Moved Permanently to CANONICAL_ORIGIN, preserving path & query.
 * - Leaves preview deployments (*.cellcloak.pages.dev) untouched so preview QA continues working.
 * - No-op when CANONICAL_ORIGIN is unset (safe prior to custom domain purchase).
 */

const LEGACY_PAGES_HOST = 'cellcloak.pages.dev';

export async function handleCanonicalRedirect(context) {
  const { request, env = {}, next } = context;
  const canonicalRaw = typeof env.CANONICAL_ORIGIN === 'string' ? env.CANONICAL_ORIGIN.trim().replace(/\/+$/, '') : '';
  if (!canonicalRaw || !/^https:\/\/[^/\s]+$/i.test(canonicalRaw) || canonicalRaw.includes('REPLACE_WITH_')) {
    return next();
  }

  let url;
  let targetOrigin;
  try {
    url = new URL(request.url);
    targetOrigin = new URL(canonicalRaw);
  } catch (_e) {
    return next();
  }

  const method = (request.method || 'GET').toUpperCase();
  if ((method !== 'GET' && method !== 'HEAD') || url.pathname.startsWith('/api/')) {
    return next();
  }

  if (url.hostname.toLowerCase() === LEGACY_PAGES_HOST && targetOrigin.hostname.toLowerCase() !== LEGACY_PAGES_HOST) {
    const dest = `${targetOrigin.origin}${url.pathname}${url.search}`;
    return new Response(null, {
      status: 301,
      headers: {
        Location: dest,
        'Cache-Control': 'public, max-age=3600',
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      },
    });
  }

  return next();
}

export async function onRequest(context) {
  return handleCanonicalRedirect(context);
}
