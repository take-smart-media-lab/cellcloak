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
      config: { ALLOWED_BENEFIT_IDS: ['REPLACE_WITH_MASKSHEET_POLAR_BENEFIT_UUID'] },
      fetchImpl: async () => {
        throw new Error('Should not call fetch when unconfigured');
      },
    });
    const res = await mgr.activateLicense('MSKS-TEST-1234');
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

  it('activates, persists, and deactivates a valid MaskSheet Pro key cleanly', async () => {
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

    const act = await mgr.activateLicense('MSKS-VALID-KEY');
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
      'masksheet_license_v1',
      JSON.stringify({
        active: true,
        key: 'MSKS-OLD',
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
    const res = await mgr.activateLicense('MSKS-BLOCKED');
    assert.equal(res.ok, false);
    assert.equal(mgr.getLicenseState().active, false);

    // Tampered future checkedAt must trigger revalidation
    let revalidated = false;
    storage.setItem(
      'masksheet_license_v1',
      JSON.stringify({ active: true, key: 'MSKS-FUTURE', activationId: 'a1', checkedAt: Date.now() + 99999999 })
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
});

describe('Cloudflare Pages Same-Origin License Proxy (/api/license/[action].js)', () => {
  async function loadProxy() {
    const fileUrl = pathToFileURL(path.resolve(__dirname, '../functions/api/license/[action].js')).href;
    return import(fileUrl);
  }

  it('blocks requests with missing or mismatched Origin headers (403)', async () => {
    const { handleLicenseRequest } = await loadProxy();
    const req = new Request('https://masksheet.pages.dev/api/license/validate', {
      method: 'POST',
      headers: {
        Origin: 'https://evil-site.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ key: 'MSKS-123' }),
    });
    const res = await handleLicenseRequest({ request: req, params: { action: 'validate' }, env: {} });
    assert.equal(res.status, 403);
    const json = await res.json();
    assert.equal(json.error, 'ORIGIN_NOT_ALLOWED');
  });

  it('rejects unknown actions (404) and non-POST methods (405)', async () => {
    const { handleLicenseRequest } = await loadProxy();
    const badActionReq = new Request('https://masksheet.pages.dev/api/license/delete-all', {
      method: 'POST',
      headers: { Origin: 'https://masksheet.pages.dev', 'Content-Type': 'application/json' },
      body: '{}',
    });
    const res404 = await handleLicenseRequest({ request: badActionReq, params: { action: 'delete-all' }, env: {} });
    assert.equal(res404.status, 404);

    const getReq = new Request('https://masksheet.pages.dev/api/license/validate', {
      method: 'GET',
      headers: { Origin: 'https://masksheet.pages.dev' },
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

    const req = new Request('https://masksheet.pages.dev/api/license/validate', {
      method: 'POST',
      headers: {
        Origin: 'https://masksheet.pages.dev',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        key: 'MSKS-TEST',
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
          POLAR_ALLOWED_BENEFIT_IDS: 'masksheet-benefit-uuid',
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

    const req = new Request('https://masksheet.pages.dev/api/license/activate', {
      method: 'POST',
      headers: {
        Origin: 'https://masksheet.pages.dev',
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
          POLAR_ALLOWED_BENEFIT_IDS: 'masksheet-benefit-uuid',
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
});
