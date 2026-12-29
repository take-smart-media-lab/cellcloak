/**
 * CellCloak & Take Studio Canonical Domain Routing Middleware (Cloudflare Pages Function)
 *
 * When env.CANONICAL_ORIGIN (e.g. "https://cellcloak.takeappproject.com") is configured:
 * - cellcloak.pages.dev/suite(.html) -> 301 -> STUDIO_HUB_ORIGIN/ (or CANONICAL_ORIGIN/suite)
 * - cellcloak.pages.dev/* (non-/api/*) -> 301 -> CANONICAL_ORIGIN/*
 * - STUDIO_HUB_ORIGIN/ -> serves /suite.html directly with strict CSP/HSTS headers (200 OK)
 * - STUDIO_HUB_ORIGIN/suite(.html) -> 301 -> STUDIO_HUB_ORIGIN/
 * - STUDIO_HUB_ORIGIN/(guides|legal|...) -> 301 -> CANONICAL_ORIGIN/*
 * - CANONICAL_ORIGIN/suite(.html) -> 301 -> STUDIO_HUB_ORIGIN/ (prevents duplicate indexing)
 * - Preview deployments (*.cellcloak.pages.dev) pass through untouched.
 */

const LEGACY_PAGES_HOST = 'cellcloak.pages.dev';

const HUB_SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
};

function parseValidOrigin(raw) {
  const s = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  if (!s || !/^https:\/\/[^/\s]+$/i.test(s) || s.includes('REPLACE_WITH_')) return null;
  try {
    return new URL(s);
  } catch (_e) {
    return null;
  }
}

function redirect301(location) {
  return new Response(null, {
    status: 301,
    headers: {
      Location: location,
      'Cache-Control': 'public, max-age=3600',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    },
  });
}

function isSuitePath(pathname) {
  return pathname === '/suite' || pathname === '/suite.html';
}

export async function handleCanonicalRedirect(context) {
  const { request, env = {}, next } = context;
  const canonicalUrl = parseValidOrigin(env.CANONICAL_ORIGIN);
  if (!canonicalUrl) {
    return next();
  }
  const hubUrl = parseValidOrigin(env.STUDIO_HUB_ORIGIN);

  let url;
  try {
    url = new URL(request.url);
  } catch (_e) {
    return next();
  }

  const method = (request.method || 'GET').toUpperCase();
  if ((method !== 'GET' && method !== 'HEAD') || url.pathname.startsWith('/api/')) {
    return next();
  }

  const host = url.hostname.toLowerCase();
  const canonicalHost = canonicalUrl.hostname.toLowerCase();
  const hubHost = hubUrl ? hubUrl.hostname.toLowerCase() : '';

  // 1. Legacy cellcloak.pages.dev -> 301 to canonical/hub
  if (host === LEGACY_PAGES_HOST && canonicalHost !== LEGACY_PAGES_HOST) {
    if (hubUrl && isSuitePath(url.pathname)) {
      return redirect301(`${hubUrl.origin}/${url.search}`);
    }
    return redirect301(`${canonicalUrl.origin}${url.pathname}${url.search}`);
  }

  // 2. www.<hubHost> -> 301 to apex hubHost
  if (hubUrl && host === `www.${hubHost}`) {
    return redirect301(`${hubUrl.origin}${url.pathname}${url.search}`);
  }

  // 3. Canonical CellCloak host /suite -> 301 to Studio Hub root
  if (hubUrl && host === canonicalHost && isSuitePath(url.pathname)) {
    return redirect301(`${hubUrl.origin}/${url.search}`);
  }

  // 4. Studio Hub host (e.g. takeappproject.com)
  if (hubUrl && host === hubHost && hubHost !== canonicalHost) {
    if (isSuitePath(url.pathname)) {
      return redirect301(`${hubUrl.origin}/${url.search}`);
    }
    if (url.pathname === '/robots.txt') {
      return new Response(`User-agent: *\nAllow: /\n\nSitemap: ${hubUrl.origin}/sitemap.xml\n`, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
        },
      });
    }
    if (url.pathname === '/sitemap.xml') {
      const xml =
        `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        `  <url>\n` +
        `    <loc>${hubUrl.origin}/</loc>\n` +
        `    <lastmod>2026-12-29</lastmod>\n` +
        `    <changefreq>monthly</changefreq>\n` +
        `    <priority>1.0</priority>\n` +
        `  </url>\n` +
        `</urlset>\n`;
      return new Response(xml, {
        status: 200,
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
        },
      });
    }
    if (url.pathname === '/') {
      if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
        const assetReq = new Request(new URL('/suite.html', url.origin), {
          method: request.method,
          headers: request.headers,
        });
        const assetRes = await env.ASSETS.fetch(assetReq);
        const headers = new Headers(assetRes.headers);
        for (const [k, v] of Object.entries(HUB_SECURITY_HEADERS)) {
          headers.set(k, v);
        }
        return new Response(assetRes.body, { status: assetRes.status, headers });
      }
      return next();
    }
    if (
      url.pathname === '/suite.css' ||
      url.pathname === '/suite.js' ||
      url.pathname === '/llms.txt' ||
      url.pathname.startsWith('/assets/')
    ) {
      return next();
    }
    return redirect301(`${canonicalUrl.origin}${url.pathname}${url.search}`);
  }

  return next();
}

export async function onRequest(context) {
  return handleCanonicalRedirect(context);
}
