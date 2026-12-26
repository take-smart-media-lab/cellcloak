/**
 * MaskSheet Public Configuration
 *
 * Zero secret API keys are stored here. Polar Customer Portal License Key endpoints
 * are proxied via same-origin Cloudflare Pages Functions (/api/license/*).
 *
 * Before enabling live Pro purchases:
 * 1. Create MaskSheet Pro Monthly ($7/mo) & Lifetime ($39) products in Polar
 *    under Organization ID fc5a4ef2-5b61-4fc8-bb34-9f2eedcd2a0a.
 * 2. Attach a License Key Benefit (max 3 activations) and copy the Benefit UUID(s)
 *    into ALLOWED_BENEFIT_IDS below AND Cloudflare Pages env var POLAR_ALLOWED_BENEFIT_IDS.
 * 3. Paste the Polar Checkout URLs into CHECKOUT_URL_MONTHLY and CHECKOUT_URL_LIFETIME.
 */
(function (root) {
  'use strict';

  const CONFIG = {
    APP_NAME: 'MaskSheet',
    VENDOR_NAME: 'Take',
    SUPPORT_EMAIL: 'take.app.support@gmail.com',
    API_BASE: '/api/license',
    ORGANIZATION_ID: 'fc5a4ef2-5b61-4fc8-bb34-9f2eedcd2a0a',
    // Strictly lock activation to MaskSheet-only Polar License Key Benefit UUID(s).
    // Fail-closed until replaced with real Polar Benefit UUID(s).
    ALLOWED_BENEFIT_IDS: ['REPLACE_WITH_MASKSHEET_POLAR_BENEFIT_UUID'],
    CHECKOUT_URL_MONTHLY: 'https://polar.sh/',
    CHECKOUT_URL_LIFETIME: 'https://polar.sh/',
    ALLOW_LOCAL_DEMO_PRO: false,
    REVALIDATE_MS: 7 * 24 * 60 * 60 * 1000,
    MAX_OFFLINE_GRACE_MS: 30 * 24 * 60 * 60 * 1000,
    FREE_LIMITS: {
      MAX_FILES: 1,
      MAX_DATA_ROWS: 300,
    },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CONFIG;
  } else {
    root.MaskSheetConfig = CONFIG;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
