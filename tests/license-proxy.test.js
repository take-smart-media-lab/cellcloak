'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const License = require('../public/lib/license.js');

function createMockStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

describe('Client License Manager (Polar + Benefit ID Lock)', () => {
  const VALID_BENEFIT = '11111111-2222-3333-4444-555555555555';
  const OTHER_PRODUCT_BENEFIT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

  it('fails closed when ALLOWED_BENEFIT_IDS is unconfigured placeholder', async () => {
    const mgr = License.createLicenseManager({
      storage: createMockStorage(),
      config: { ALLOWED_BENEFIT_IDS: ['REPLACE_WITH_CELLCLOAK_POLAR_BENEFIT_UUID'] },
      fetchImpl: async () => {
        throw new Error('Should not call fetch when unconfigured');
      },
    });
    const res = await mgr.activateLicense('CCLK-TEST-1234');
    assert.equal(res.ok, false);
    assert.equal(res.error, 'NOT_CONFIGURED');
  });

  it('rejects wrong-product keys BEFORE calling /activate so no device slot is burned', async () => {
    const calls = [];
    const mgr = License.createLicenseManager({
      storage: createMockStorage(),
      config: { ALLOWED_BENEFIT_IDS: [VALID_BENEFIT] },
      fetchImpl: async (url) => {
        calls.push(url);
        return new Response(
          JSON.stringify({ status: 'granted', benefit_id: OTHER_PRODUCT_BENEFIT }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    const res = await mgr.activateLicense('GUIDE-KEY-9999');
    assert.equal(res.ok, false);
    assert.equal(res.error, 'WRONG_PRODUCT');
    assert.deepEqual(calls, ['/api/license/validate']); // /activate was NEVER called!
  });

  it('activates, persists, and deactivates a valid CellCloak Pro key cleanly', async () => {
    const calls = [];
    const storage = createMockStorage();
    const mgr = License.createLicenseManager({
      storage,
      config: { ALLOWED_BENEFIT_IDS: [VALID_BENEFIT] },
      fetchImpl: async (url) => {
        calls.push(url);
        if (url.endsWith('/validate')) {
          return new Response(
            JSON.stringify({ status: 'granted', benefit_id: VALID_BENEFIT }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/activate')) {
          return new Response(
            JSON.stringify({ id: 'act_abc123' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/deactivate')) {
          return new Response(null, { status: 204 });
        }
        throw new Error('Unexpected URL ' + url);
      },
    });

    const act = await mgr.activateLicense('CCLK-VALID-KEY');
    assert.equal(act.ok, true);
    assert.equal(mgr.getLicenseState().active, true);
    assert.equal(mgr.getLicenseState().activationId, 'act_abc123');

    const deact = await mgr.deactivateLicense();
    assert.equal(deact.remoteDeactivated, true);
    assert.equal(mgr.getLicenseState().active, false);
    assert.deepEqual(calls, ['/api/license/validate', '/api/license/activate', '/api/license/deactivate']);
  });

  it('revokes license after 30-day offline grace ceiling expires', async () => {
    const storage = createMockStorage();
    storage.setItem(
      'cellcloak_license_v1',
      JSON.stringify({
        active: true,
        key: 'CCLK-OLD',
        activationId: 'act_1',
        checkedAt: Date.now() - 31 * 24 * 60 * 60 * 1000,
      })
    );
    const mgr = License.createLicenseManager({
      storage,
      config: { ALLOWED_BENEFIT_IDS: [VALID_BENEFIT] },
      fetchImpl: async () => {
        throw new Error('Offline');
      },
    });

    const refreshed = await mgr.refreshLicenseIfStale();
    assert.equal(refreshed.active, false);
  });

  it('fails closed on 403 error containing "activation" and forces revalidation on future checkedAt', async () => {
    const storage = createMockStorage();
    const mgr = License.createLicenseManager({
      storage,
      config: { ALLOWED_BENEFIT_IDS: [VALID_BENEFIT] },
      fetchImpl: async (url) => {
        if (url.endsWith('/validate')) {
          return new Response(
            JSON.stringify({ status: 'granted', benefit_id: VALID_BENEFIT, limit_activations: 3 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({ detail: 'Activation disabled for this license' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });
    const res = await mgr.activateLicense('CCLK-BLOCKED');
    assert.equal(res.ok, false);
    assert.equal(mgr.getLicenseState().active, false);

    // Tampered future checkedAt must trigger revalidation
    let revalidated = false;
    storage.setItem(
      'cellcloak_license_v1',
      JSON.stringify({ active: true, key: 'CCLK-FUTURE', activationId: 'a1', checkedAt: Date.now() + 99999999 })
    );
    const mgr2 = License.createLicenseManager({
      storage,
      config: { ALLOWED_BENEFIT_IDS: [VALID_BENEFIT] },
      fetchImpl: async () => {
        revalidated = true;
        return new Response(JSON.stringify({ status: 'revoked' }), { status: 200 });
      },
    });
    const r2 = await mgr2.refreshLicenseIfStale();
    assert.equal(revalidated, true);
    assert.equal(r2.active, false);
  });

  it('blocks empty-key + future-date localStorage forgery and preserves activationId when remote deactivate fails', async () => {
    const storage = createMockStorage();
    // Forged empty key with future timestamp must fail closed immediately
    storage.setItem(
      'cellcloak_license_v1',
      JSON.stringify({ active: true, key: '   ', activationId: '', checkedAt: Date.now() + 365 * 86400 * 1000 })
    );
    const mgr = License.createLicenseManager({
      storage,
      config: { ALLOWED_BENEFIT_IDS: [VALID_BENEFIT] },
      fetchImpl: async () => {
        throw new Error('Offline');
      },
    });
    assert.equal(mgr.getLicenseState().active, false);

    // checkedAt <= 0 must also fail closed immediately
    storage.setItem(
      'cellcloak_license_v1',
      JSON.stringify({ active: true, key: 'CCLK-VALID-1234', activationId: 'act_1', checkedAt: 0 })
    );
    assert.equal(mgr.getLicenseState().active, false);

    // Future checkedAt (> +24h) denies Pro synchronously while allowing forced revalidation
    storage.setItem(
      'cellcloak_license_v1',
      JSON.stringify({ active: true, key: 'CCLK-VALID-1234', activationId: 'act_1', checkedAt: Date.now() + 48 * 3600 * 1000 })
    );
    const futureState = mgr.getLicenseState();
    assert.equal(futureState.active, false);
    assert.equal(futureState.needsRevalidation, true);

    // Failed remote deactivate MUST keep local activationId so user never burns 1 of 3 device slots permanently
    storage.setItem(
      'cellcloak_license_v1',
      JSON.stringify({ active: true, key: 'CCLK-VALID-1234', activationId: 'act_keep_me', checkedAt: Date.now() })
    );
    const failDeact = await mgr.deactivateLicense();
    assert.equal(failDeact.ok, false);
    assert.equal(failDeact.remoteDeactivated, false);
    assert.equal(mgr.getLicenseState().active, true);
    assert.equal(mgr.getLicenseState().activationId, 'act_keep_me');
  });
});

describe('Cloudflare Pages Same-Origin License Proxy (/api/license/[action].js)', () => {
  async function loadProxy() {
    const fileUrl = pathToFileURL(path.resolve(__dirname, '../functions/api/license/[action].js')).href;
    return import(fileUrl);
  }

  it('blocks requests with missing or mismatched Origin headers (403)', async () => {
    const { handleLicenseRequest } = await loadProxy();
    const req = new Request('https://cellcloak.pages.dev/api/license/validate', {
      method: 'POST',
      headers: {
        Origin: 'https://evil-site.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ key: 'CCLK-123' }),
    });
    const res = await handleLicenseRequest({ request: req, params: { action: 'validate' }, env: {} });
    assert.equal(res.status, 403);
    const json = await res.json();
    assert.equal(json.error, 'ORIGIN_NOT_ALLOWED');
  });

  it('rejects unknown actions (404) and non-POST methods (405)', async () => {
    const { handleLicenseRequest } = await loadProxy();
    const badActionReq = new Request('https://cellcloak.pages.dev/api/license/delete-all', {
      method: 'POST',
      headers: { Origin: 'https://cellcloak.pages.dev', 'Content-Type': 'application/json' },
      body: '{}',
    });
    const res404 = await handleLicenseRequest({ request: badActionReq, params: { action: 'delete-all' }, env: {} });
    assert.equal(res404.status, 404);

    const getReq = new Request('https://cellcloak.pages.dev/api/license/validate', {
      method: 'GET',
      headers: { Origin: 'https://cellcloak.pages.dev' },
    });
    const res405 = await handleLicenseRequest({ request: getReq, params: { action: 'validate' }, env: {} });
    assert.equal(res405.status, 405);
  });

  it('server-pins Organization ID and enforces POLAR_ALLOWED_BENEFIT_IDS on validate', async () => {
    const { handleLicenseRequest } = await loadProxy();
    let forwardedBody = null;
    const mockFetch = async (url, init) => {
      assert.equal(url, 'https://api.polar.sh/v1/customer-portal/license-keys/validate');
      forwardedBody = JSON.parse(init.body);
      return new Response(
        JSON.stringify({ status: 'granted', benefit_id: 'other-product-uuid' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const req = new Request('https://cellcloak.pages.dev/api/license/validate', {
      method: 'POST',
      headers: {
        Origin: 'https://cellcloak.pages.dev',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        key: 'CCLK-TEST',
        organization_id: 'attacker-org-id-should-be-ignored',
        extra_field: 'stripped',
      }),
    });

    const res = await handleLicenseRequest(
      {
        request: req,
        params: { action: 'validate' },
        env: {
          POLAR_ORGANIZATION_ID: 'fc5a4ef2-5b61-4fc8-bb34-9f2eedcd2a0a',
          POLAR_ALLOWED_BENEFIT_IDS: 'cellcloak-benefit-uuid',
        },
      },
      mockFetch
    );

    // Server pinned org ID & stripped extra fields
    assert.equal(forwardedBody.organization_id, 'fc5a4ef2-5b61-4fc8-bb34-9f2eedcd2a0a');
    assert.equal(forwardedBody.extra_field, undefined);
    // Defense-in-depth rejected wrong product benefit ID
    assert.equal(res.status, 403);
    const json = await res.json();
    assert.equal(json.error, 'WRONG_PRODUCT');
    assert.equal(res.headers.get('Cache-Control'), 'no-store, no-cache, must-revalidate');
  });

  it('blocks direct /activate calls for wrong-product keys BEFORE forwarding to Polar /activate', async () => {
    const { handleLicenseRequest } = await loadProxy();
    const polarUrlsCalled = [];
    const mockFetch = async (url) => {
      polarUrlsCalled.push(url);
      return new Response(
        JSON.stringify({ status: 'granted', benefit_id: 'other-product-uuid' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const req = new Request('https://cellcloak.pages.dev/api/license/activate', {
      method: 'POST',
      headers: {
        Origin: 'https://cellcloak.pages.dev',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ key: 'OTHER-KEY', label: 'Attacker' }),
    });

    const res = await handleLicenseRequest(
      {
        request: req,
        params: { action: 'activate' },
        env: {
          POLAR_ORGANIZATION_ID: 'fc5a4ef2-5b61-4fc8-bb34-9f2eedcd2a0a',
          POLAR_ALLOWED_BENEFIT_IDS: 'cellcloak-benefit-uuid',
        },
      },
      mockFetch
    );

    assert.equal(res.status, 403);
    const json = await res.json();
    assert.equal(json.error, 'WRONG_PRODUCT');
    // Polar /activate must NEVER have been called!
    assert.deepEqual(polarUrlsCalled, ['https://api.polar.sh/v1/customer-portal/license-keys/validate']);
  });

  it('fails closed with HTTP 503 when POLAR_ALLOWED_BENEFIT_IDS is missing or placeholder, sets HSTS, and requires benefit_id on activate', async () => {
    const { handleLicenseRequest } = await loadProxy();
    const req503 = new Request('https://cellcloak.pages.dev/api/license/validate', {
      method: 'POST',
      headers: { Origin: 'https://cellcloak.pages.dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'CCLK-VALID-1234' }),
    });
    const res503 = await handleLicenseRequest(
      { request: req503, params: { action: 'validate' }, env: { POLAR_ALLOWED_BENEFIT_IDS: 'REPLACE_WITH_UUID' } },
      async () => { throw new Error('Must fail closed before calling Polar'); }
    );
    assert.equal(res503.status, 503);
    assert.equal((await res503.json()).error, 'NOT_CONFIGURED');
    assert.ok((res503.headers.get('Strict-Transport-Security') || '').includes('max-age=31536000'));

    // Rejects malformed / too-short keys (400)
    const badKeyReq = new Request('https://cellcloak.pages.dev/api/license/validate', {
      method: 'POST',
      headers: { Origin: 'https://cellcloak.pages.dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'a b!' }),
    });
    const badKeyRes = await handleLicenseRequest(
      { request: badKeyReq, params: { action: 'validate' }, env: { POLAR_ALLOWED_BENEFIT_IDS: 'cellcloak-benefit-uuid' } },
      async () => { throw new Error('Must reject invalid key format'); }
    );
    assert.equal(badKeyRes.status, 400);

    // Rejects /activate response missing benefit_id (403 WRONG_PRODUCT)
    const missingBidReq = new Request('https://cellcloak.pages.dev/api/license/activate', {
      method: 'POST',
      headers: { Origin: 'https://cellcloak.pages.dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'CCLK-VALID-1234' }),
    });
    const missingBidRes = await handleLicenseRequest(
      { request: missingBidReq, params: { action: 'activate' }, env: { POLAR_ALLOWED_BENEFIT_IDS: 'cellcloak-benefit-uuid' } },
      async (url) => {
        if (url.endsWith('/validate')) {
          return new Response(JSON.stringify({ status: 'granted', benefit_id: 'cellcloak-benefit-uuid' }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: 'act_no_bid' }), { status: 200 });
      }
    );
    assert.equal(missingBidRes.status, 403);
    assert.equal((await missingBidRes.json()).error, 'WRONG_PRODUCT');
  });

  it('propagates 503 NOT_CONFIGURED, preserves activationId on non-WRONG_PRODUCT 403, and enforces CANONICAL_ORIGIN redirect & WAF bypass lock', async () => {
    const testCfg = {
      ORGANIZATION_ID: 'fc5a4ef2-5b61-4fc8-bb34-9f2eedcd2a0a',
      ALLOWED_BENEFIT_IDS: ['cellcloak-benefit-uuid'],
    };
    // 1. Client propagates 503 NOT_CONFIGURED instead of masking it as NETWORK_ERROR
    const mgr503 = License.createLicenseManager({
      config: testCfg,
      storage: createMockStorage(),
      fetchImpl: async () => new Response(JSON.stringify({ error: 'NOT_CONFIGURED' }), { status: 503 }),
    });
    const res503 = await mgr503.activateLicense('CCLK-VALID-1234');
    assert.equal(res503.ok, false);
    assert.equal(res503.error, 'NOT_CONFIGURED');

    // 2. Client refresh does NOT wipe activationId on temporary WAF/Origin 403 (only on WRONG_PRODUCT/EXPIRED)
    const storage = createMockStorage();
    const tenDaysAgo = Date.now() - 10 * 24 * 60 * 60 * 1000;
    storage.setItem(
      'cellcloak_license_v1',
      JSON.stringify({ active: true, key: 'CCLK-VALID-1234', activationId: 'act_keep_me', checkedAt: tenDaysAgo })
    );
    const mgrWaf403 = License.createLicenseManager({
      config: testCfg,
      storage,
      fetchImpl: async () => new Response('<html>Cloudflare 403</html>', { status: 403 }),
    });
    const refreshed = await mgrWaf403.refreshLicenseIfStale();
    assert.equal(refreshed.active, true);
    assert.equal(refreshed.activationId, 'act_keep_me');

    // 3. Server proxy blocks direct pages.dev API hits when CANONICAL_ORIGIN is set (closes WAF bypass)
    const { handleLicenseRequest } = await loadProxy();
    const pagesReq = new Request('https://cellcloak.pages.dev/api/license/validate', {
      method: 'POST',
      headers: { Origin: 'https://cellcloak.pages.dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'CCLK-VALID-1234' }),
    });
    const blockedPagesRes = await handleLicenseRequest(
      {
        request: pagesReq,
        params: { action: 'validate' },
        env: {
          POLAR_ALLOWED_BENEFIT_IDS: 'cellcloak-benefit-uuid',
          CANONICAL_ORIGIN: 'https://cellcloak.app',
        },
      },
      async () => { throw new Error('Must block pages.dev API hit when CANONICAL_ORIGIN is set'); }
    );
    assert.equal(blockedPagesRes.status, 403);
    assert.equal((await blockedPagesRes.json()).error, 'ORIGIN_NOT_ALLOWED');

    // 4. Server proxy rejects expired key before calling Polar /activate
    const expReq = new Request('https://cellcloak.app/api/license/activate', {
      method: 'POST',
      headers: { Origin: 'https://cellcloak.app', 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'CCLK-EXPIRED-1234' }),
    });
    const expCalls = [];
    const expRes = await handleLicenseRequest(
      {
        request: expReq,
        params: { action: 'activate' },
        env: {
          POLAR_ALLOWED_BENEFIT_IDS: 'cellcloak-benefit-uuid',
          CANONICAL_ORIGIN: 'https://cellcloak.app',
        },
      },
      async (url) => {
        expCalls.push(url);
        return new Response(
          JSON.stringify({ status: 'granted', benefit_id: 'cellcloak-benefit-uuid', expires_at: '2020-01-01T00:00:00Z' }),
          { status: 200 }
        );
      }
    );
    assert.equal(expRes.status, 403);
    assert.equal((await expRes.json()).error, 'EXPIRED');
    assert.deepEqual(expCalls, ['https://api.polar.sh/v1/customer-portal/license-keys/validate']);

    // 5. Canonical redirect middleware redirects cellcloak.pages.dev -> CANONICAL_ORIGIN with 301, ignores previews & /api/*
    const mwPath = path.resolve(__dirname, '../functions/_middleware.js');
    const { handleCanonicalRedirect } = await import(pathToFileURL(mwPath).href);
    let nextCalled = false;
    const redir = await handleCanonicalRedirect({
      request: new Request('https://cellcloak.pages.dev/guides/shift-jis-mojibake?ref=zenn', { method: 'GET' }),
      env: { CANONICAL_ORIGIN: 'https://cellcloak.app' },
      next: async () => { nextCalled = true; return new Response('ok'); },
    });
    assert.equal(redir.status, 301);
    assert.equal(redir.headers.get('location'), 'https://cellcloak.app/guides/shift-jis-mojibake?ref=zenn');
    assert.equal(nextCalled, false);

    // Preview URL passes through untouched
    const previewRes = await handleCanonicalRedirect({
      request: new Request('https://abc123.cellcloak.pages.dev/', { method: 'GET' }),
      env: { CANONICAL_ORIGIN: 'https://cellcloak.app' },
      next: async () => new Response('preview-ok', { status: 200 }),
    });
    assert.equal(previewRes.status, 200);

    // Studio Hub routing: takeappproject.com/ serves suite.html with strict CSP; /suite redirects to hub root
    const hubRes = await handleCanonicalRedirect({
      request: new Request('https://takeappproject.com/', { method: 'GET' }),
      env: {
        CANONICAL_ORIGIN: 'https://cellcloak.takeappproject.com',
        STUDIO_HUB_ORIGIN: 'https://takeappproject.com',
        ASSETS: {
          fetch: async (r) => {
            assert.equal(new URL(r.url).pathname, '/suite.html');
            return new Response('<html>suite</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
          },
        },
      },
      next: async () => { throw new Error('Should serve suite.html via ASSETS.fetch'); },
    });
    assert.equal(hubRes.status, 200);
    assert.ok((hubRes.headers.get('Content-Security-Policy') || '').includes("connect-src 'self';"));

    const suiteToHub = await handleCanonicalRedirect({
      request: new Request('https://cellcloak.takeappproject.com/suite', { method: 'GET' }),
      env: {
        CANONICAL_ORIGIN: 'https://cellcloak.takeappproject.com',
        STUDIO_HUB_ORIGIN: 'https://takeappproject.com',
      },
      next: async () => new Response('wrong', { status: 200 }),
    });
    assert.equal(suiteToHub.status, 301);
    assert.equal(suiteToHub.headers.get('location'), 'https://takeappproject.com/');
  });
});
