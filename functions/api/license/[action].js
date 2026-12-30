/**
 * CellCloak Same-Origin Polar License Proxy (Cloudflare Pages Function)
 * Route: /api/license/:action  (validate | activate | deactivate)
 *
 * Security guarantees:
 * - Zero file or user spreadsheet data ever touches this endpoint.
 * - Strict Origin verification (same-origin + optional env.ALLOWED_ORIGINS).
 * - Blocks cross-site/untrusted Sec-Fetch-Site requests and non-POST methods.
 * - Server-pins Polar Organization ID so proxy cannot be abused for other orgs.
 * - Enforces POLAR_ALLOWED_BENEFIT_IDS on BOTH /validate AND /activate (server-side
 *   pre-validation before forwarding /activate so wrong-product keys never burn slots).
 * - Whitelists payload fields, enforces 4 KB UTF-8 byte cap, upstream timeout, and no-store headers.
 */

const POLAR_API_BASE = 'https://api.polar.sh/v1/customer-portal/license-keys';
const DEFAULT_ORG_ID = 'fc5a4ef2-5b61-4fc8-bb34-9f2eedcd2a0a';
const ALLOWED_ACTIONS = new Set(['validate', 'activate', 'deactivate']);
const MAX_BODY_BYTES = 4096;
const UPSTREAM_TIMEOUT_MS = 10000;
const utf8Encoder = new TextEncoder();

function buildHeaders(origin) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    Vary: 'Origin',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildHeaders(origin),
  });
}

function parseOriginConfig(requestUrl, env) {
  let selfOrigin = '';
  try {
    selfOrigin = new URL(requestUrl).origin;
  } catch (_e) {
    selfOrigin = '';
  }
  const canonicalRaw = env && typeof env.CANONICAL_ORIGIN === 'string' ? env.CANONICAL_ORIGIN.trim().replace(/\/+$/, '') : '';
  const canonicalOrigin = /^https:\/\/[^/\s]+$/i.test(canonicalRaw) && !canonicalRaw.includes('REPLACE_WITH_') ? canonicalRaw : '';

  const extraAllowed = new Set();
  const extra = env && typeof env.ALLOWED_ORIGINS === 'string' ? env.ALLOWED_ORIGINS : '';
  for (const raw of extra.split(',')) {
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (trimmed) extraAllowed.add(trimmed);
  }
  if (canonicalOrigin) extraAllowed.add(canonicalOrigin);

  const allAllowed = new Set(extraAllowed);
  // When CANONICAL_ORIGIN is configured (custom domain live), block direct *.pages.dev API hits so WAF cannot be bypassed.
  const isPagesDevHost = /\.pages\.dev$/i.test(selfOrigin);
  if (selfOrigin && (!canonicalOrigin || !isPagesDevHost)) {
    allAllowed.add(selfOrigin);
  }
  return { selfOrigin, canonicalOrigin, isPagesDevHost, extraAllowed, allAllowed };
}

function parseAllowedBenefits(env) {
  const raw = env && typeof env.POLAR_ALLOWED_BENEFIT_IDS === 'string' ? env.POLAR_ALLOWED_BENEFIT_IDS : '';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('REPLACE_WITH_'));
}

function extractBenefitId(json) {
  if (!json || typeof json !== 'object') return '';
  return json.benefit_id || (json.license_key && json.license_key.benefit_id) || '';
}

function extractExpiresAt(json) {
  if (!json || typeof json !== 'object') return null;
  return json.expires_at || (json.license_key && json.license_key.expires_at) || null;
}

function extractStatus(json) {
  if (!json || typeof json !== 'object') return '';
  return json.status || (json.license_key && json.license_key.status) || '';
}

async function readBoundedUtf8Body(request, maxBytes) {
  const contentLength = parseInt(request.headers.get('Content-Length') || '', 10);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, error: 'PAYLOAD_TOO_LARGE', status: 413 };
  }

  if (request.body && typeof request.body.getReader === 'function') {
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch (_e) {}
          return { ok: false, error: 'PAYLOAD_TOO_LARGE', status: 413 };
        }
        chunks.push(value);
      }
    } catch (_e) {
      return { ok: false, error: 'INVALID_BODY', status: 400 };
    }
    if (total === 0) {
      return { ok: false, error: 'INVALID_BODY', status: 400 };
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return { ok: true, text: new TextDecoder('utf-8', { fatal: false }).decode(merged) };
  }

  let text;
  try {
    text = await request.text();
  } catch (_e) {
    return { ok: false, error: 'INVALID_BODY', status: 400 };
  }
  if (!text) {
    return { ok: false, error: 'INVALID_BODY', status: 400 };
  }
  if (utf8Encoder.encode(text).byteLength > maxBytes) {
    return { ok: false, error: 'PAYLOAD_TOO_LARGE', status: 413 };
  }
  return { ok: true, text };
}

async function fetchPolar(doFetch, action, payload) {
  const init = {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'CellCloak-License-Proxy/1.0',
    },
    body: JSON.stringify(payload),
  };
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    init.signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  }
  return doFetch(`${POLAR_API_BASE}/${action}`, init);
}

export async function handleLicenseRequest(context, fetchImpl) {
  const { request, params, env = {} } = context;
  const doFetch = fetchImpl || fetch;

  const action = params && typeof params.action === 'string' ? params.action : '';
  if (!ALLOWED_ACTIONS.has(action)) {
    return jsonResponse({ error: 'NOT_FOUND' }, 404, '');
  }

  // Strict Origin, canonical host (WAF-bypass lock), & Sec-Fetch-Site validation
  const { selfOrigin, canonicalOrigin, extraAllowed, allAllowed } = parseOriginConfig(request.url, env);
  if (canonicalOrigin && selfOrigin && selfOrigin !== canonicalOrigin) {
    return jsonResponse({ error: 'ORIGIN_NOT_ALLOWED' }, 403, '');
  }
  const origin = (request.headers.get('Origin') || '').trim().replace(/\/+$/, '');
  const fetchSite = (request.headers.get('Sec-Fetch-Site') || '').trim().toLowerCase();

  const fetchSiteBlocked =
    fetchSite === 'cross-site' ||
    (fetchSite === 'same-site' && !extraAllowed.has(origin));

  if (!origin || !allAllowed.has(origin) || fetchSiteBlocked) {
    return jsonResponse({ error: 'ORIGIN_NOT_ALLOWED' }, 403, '');
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Accept',
        'Access-Control-Max-Age': '600',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        Vary: 'Origin',
      },
    });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405, origin);
  }

  const contentType = (request.headers.get('Content-Type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return jsonResponse({ error: 'UNSUPPORTED_MEDIA_TYPE' }, 415, origin);
  }

  const readRes = await readBoundedUtf8Body(request, MAX_BODY_BYTES);
  if (!readRes.ok) {
    return jsonResponse({ error: readRes.error }, readRes.status, origin);
  }

  let body;
  try {
    body = JSON.parse(readRes.text);
  } catch (_e) {
    return jsonResponse({ error: 'INVALID_JSON' }, 400, origin);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ error: 'INVALID_JSON' }, 400, origin);
  }

  const key = typeof body.key === 'string' ? body.key.trim() : '';
  if (!key || key.length < 6 || key.length > 256 || !/^[A-Za-z0-9][A-Za-z0-9_-]{4,254}[A-Za-z0-9]$/.test(key)) {
    return jsonResponse({ error: 'INVALID_KEY' }, 400, origin);
  }

  // Always pin Organization ID server-side
  const organizationId = (env.POLAR_ORGANIZATION_ID || DEFAULT_ORG_ID).trim();
  const allowedBenefits = parseAllowedBenefits(env);

  // Fail-closed: never allow validate/activate when POLAR_ALLOWED_BENEFIT_IDS is missing or placeholder
  if ((action === 'validate' || action === 'activate') && allowedBenefits.length === 0) {
    return jsonResponse({ error: 'NOT_CONFIGURED' }, 503, origin);
  }

  const upstreamPayload = {
    key,
    organization_id: organizationId,
  };

  if (action === 'validate') {
    if (typeof body.activation_id === 'string' && body.activation_id.trim()) {
      upstreamPayload.activation_id = body.activation_id.trim().slice(0, 128);
    }
  } else if (action === 'activate') {
    const label = typeof body.label === 'string' && body.label.trim()
      ? body.label.trim().slice(0, 80)
      : 'CellCloak Web Browser';
    upstreamPayload.label = label;

    // Server-side pre-validation BEFORE /activate so wrong-product keys can NEVER burn slots
    if (allowedBenefits.length > 0) {
      let preRes;
      try {
        preRes = await fetchPolar(doFetch, 'validate', {
          key,
          organization_id: organizationId,
        });
      } catch (_err) {
        return jsonResponse({ error: 'UPSTREAM_UNREACHABLE' }, 502, origin);
      }

      if (!preRes.ok) {
        let preErrJson = null;
        try { preErrJson = await preRes.json(); } catch (_e) {}
        return jsonResponse(preErrJson || { error: 'INVALID_KEY' }, preRes.status, origin);
      }

      let preJson = null;
      try {
        preJson = await preRes.json();
      } catch (_e) {
        return jsonResponse({ error: 'UPSTREAM_INVALID_RESPONSE' }, 502, origin);
      }

      if (extractStatus(preJson) !== 'granted') {
        return jsonResponse({ error: 'INVALID_KEY' }, 403, origin);
      }
      const preExpiresAt = extractExpiresAt(preJson);
      if (preExpiresAt && Number.isFinite(Date.parse(preExpiresAt)) && Date.parse(preExpiresAt) <= Date.now()) {
        return jsonResponse({ error: 'EXPIRED' }, 403, origin);
      }
      const preBid = extractBenefitId(preJson);
      if (!preBid || !allowedBenefits.includes(preBid)) {
        return jsonResponse({ error: 'WRONG_PRODUCT' }, 403, origin);
      }
    }
  } else if (action === 'deactivate') {
    const activationId = typeof body.activation_id === 'string' ? body.activation_id.trim() : '';
    if (!activationId || activationId.length > 128) {
      return jsonResponse({ error: 'MISSING_ACTIVATION_ID' }, 400, origin);
    }
    upstreamPayload.activation_id = activationId;
  }

  let upstreamRes;
  try {
    upstreamRes = await fetchPolar(doFetch, action, upstreamPayload);
  } catch (_err) {
    return jsonResponse({ error: 'UPSTREAM_UNREACHABLE' }, 502, origin);
  }

  if (upstreamRes.status === 204) {
    return new Response(null, {
      status: 204,
      headers: buildHeaders(origin),
    });
  }

  let upstreamJson = null;
  try {
    upstreamJson = await upstreamRes.json();
  } catch (_e) {
    return jsonResponse({ error: 'UPSTREAM_INVALID_RESPONSE' }, 502, origin);
  }

  // Defense-in-depth Benefit UUID verification on BOTH validate and activate responses (mandatory !bid check)
  if ((action === 'validate' || action === 'activate') && upstreamRes.ok) {
    const bid = extractBenefitId(upstreamJson);
    if (!bid || !allowedBenefits.includes(bid)) {
      return jsonResponse({ error: 'WRONG_PRODUCT' }, 403, origin);
    }
  }

  return jsonResponse(upstreamJson, upstreamRes.status, origin);
}

export async function onRequest(context) {
  return handleLicenseRequest(context);
}
