# CellCloak Deployment, Custom Domain, WAF & E2E Payment Runbook

## 1. Polar Product & License Benefit Setup

Organization ID (pinned in `public/lib/config.js` and `wrangler.toml`):
`fc5a4ef2-5b61-4fc8-bb34-9f2eedcd2a0a`

CellCloak License Key Benefit UUID (pinned in `public/lib/config.js` and `wrangler.toml`):
`dd2e9603-904d-4f94-883a-4b09a3b7dc53`

- **Single Multi-Plan Checkout Link** (`CHECKOUT_MULTI_PLAN: true`):
  `https://buy.polar.sh/polar_cl_0cKwd3vcY4NtuZbn9Qu85TlVZ9EPsaisHO6Sf04JZey`
- Verify in Polar Dashboard that **both** CellCloak Pro Monthly ($7/mo) and Lifetime ($39) have the **same** License Key Benefit (`dd2e9603-904d-4f94-883a-4b09a3b7dc53`, Prefix `CCLK`, Limit Activations `3`) attached, and that **Allow Discount Codes** is enabled on the Checkout Link for QA testing.
- Always keep `ALLOW_LOCAL_DEMO_PRO: false` in `public/lib/config.js`.

---

## 2. Cloudflare Pages Deployment ($0/month Free Tier)

> **Important (`wrangler.toml` Single Source of Truth):** Because `wrangler.toml` exists in the repo root, Cloudflare Pages treats `[vars]` in `wrangler.toml` as authoritative. Manage plain-text vars (`POLAR_ORGANIZATION_ID`, `POLAR_ALLOWED_BENEFIT_IDS`, `CANONICAL_ORIGIN`, `ALLOWED_ORIGINS`) in `wrangler.toml` rather than only in the Dashboard UI.

1. Build settings on Cloudflare Pages (`take-smart-media-lab/cellcloak`):
   - Framework preset: `None`
   - Build command: *(empty — zero build step)*
   - Build output directory: `public`
   - Cloudflare Pages auto-deploys `functions/_middleware.js` and `functions/api/license/[action].js`.
2. **Analytics Policy (Strict Zero Client JS):**
   - **DO NOT enable Cloudflare Web Analytics JS beacon** (`static.cloudflareinsights.com`). Enabling it conflicts with `script-src 'self'; connect-src 'self';`, `public/legal/privacy.html`, and the DevTools 0-bytes proof.
   - Instead, measure traffic with **zero browser requests**:
     1. **Cloudflare Server-Side Zone Traffic Analytics** (automatically available once Custom Domain is attached)
     2. **Google Search Console** (DNS TXT domain property)
     3. **Bing Webmaster Tools + Cloudflare Crawler Hints (IndexNow)**
     4. **Polar Dashboard / Chrome Web Store / Zenn / X native metrics**

---

## 3. Custom Domain Migration (Zero-Downtime + SEO 301 + WAF Bypass Lock)

1. Purchase domain (recommended: **`cellcloak.com`** or **`cellcloak.app`** via Cloudflare Registrar, ~$10–$14/yr at cost).
2. In **Cloudflare Pages -> cellcloak -> Custom domains -> Set up a custom domain**, add apex domain (e.g. `cellcloak.app`) and wait until SSL status is **Active**.
3. In the custom domain's **Cloudflare Zone**:
   - **SSL/TLS -> Overview**: `Full (strict)` + **Edge Certificates -> Always Use HTTPS**: ON.
   - **DNS**: Add a proxied `AAAA` record `www` -> `100::` (orange cloud ON).
   - **Rules -> Redirect Rules**: `www.<domain>` -> `301` -> `https://<domain>${http.request.uri.path}` (preserve query string).
   - **Caching -> Configuration -> Crawler Hints**: ON (free IndexNow notifications).
4. Run the 1-command migration script locally:
   ```powershell
   node scripts/switch-domain.mjs https://<your-domain> --dry-run
   node scripts/switch-domain.mjs https://<your-domain>
   npm test
   ```
   This updates `public/`, `wrangler.toml` (`CANONICAL_ORIGIN` + `ALLOWED_ORIGINS`), and sister LPs (`guideclean-site` / `maskclean-site`).
   - Once `CANONICAL_ORIGIN` is deployed:
     - `functions/_middleware.js` automatically returns **301 Moved Permanently** from `cellcloak.pages.dev/*` to `https://<your-domain>/*`.
     - `functions/api/license/[action].js` automatically returns **403 `ORIGIN_NOT_ALLOWED`** for direct `*.pages.dev/api/license/*` hits so attackers cannot bypass Zone WAF Rate Limiting.
5. Commit & push CellCloak (and sister LP repos).

---

## 4. Cloudflare Free Plan WAF Rate Limiting Rule (Custom Domain Zone)

> **Free Plan Constraints:** 1 rate-limiting rule per Zone, **10 seconds fixed period**, **10 seconds fixed mitigation timeout**, IP-based counter. Custom domain Zone (orange cloud proxied) is required.

In **Cloudflare Dashboard -> `<your-domain>` -> Security -> WAF -> Rate limiting rules -> Create rule**:
- **Rule name**: `CellCloak License API Rate Limit`
- **Expression (Edit expression)**:
  ```
  starts_with(http.request.uri.path, "/api/license/")
  ```
- **Characteristics**: `IP`
- **Requests**: `8` per `10 seconds` *(1 valid activation = 2 requests: `/validate` + `/activate`)*
- **Action**: `Block` *(returns HTTP `429` JSON-safe block; NEVER choose Managed Challenge for `fetch()` APIs)*
- **Duration**: `10 seconds` (Free plan max)

---

## 5. Google Search Console Verification

1. Open Google Search Console -> **Add property -> Domain** (`<your-domain>`).
2. Click **Start verification -> Cloudflare** (automatic DNS TXT verification — zero HTML edits).
3. Submit sitemap: `https://<your-domain>/sitemap.xml` (verify Status: `Success`, 9 URLs).
4. Request indexing for `/`, `/suite`, and all 4 `/guides/*` URLs, inspecting the rendered screenshot to verify Japanese text renders intact.

---

## 6. Polar Production End-to-End Payment & License Runbook

Run this **after** custom domain deployment (or on `pages.dev` before any real customers exist):

1. **Pre-check (Polar Dashboard)**:
   - Confirm Monthly ($7) & Lifetime ($39) both attach Benefit `dd2e9603-904d-4f94-883a-4b09a3b7dc53` (Limit `3`).
   - Create a **100% off test discount code** (`Catalog -> Discounts`): random code (e.g. `CCLK-QA-8K4M9P2X`), **Max Redemptions: `1`**, **Expires in 24h**, **Duration: `Once`**, restricted to CellCloak.
2. **Checkout**:
   - Click the Lifetime ($39) buy button on CellCloak -> confirm Monthly/Lifetime toggle -> pick **Lifetime** -> apply 100% discount code -> verify total is **`$0.00`** -> complete checkout with `take.app.support+qa@gmail.com`.
3. **Browser A (Normal Window + DevTools Network/Console)**:
   - Run sample CSV conversion -> verify **0 outgoing network requests** & **0 CSP console errors**.
   - *(Optional negative check)* Enter a RedacTab or GuideClean key -> verify `403 WRONG_PRODUCT` and 0 slot burned.
   - Enter the `CCLK-...` key -> verify `POST /api/license/validate` (200) + `POST /api/license/activate` (200), `Pro` unlocks (`.xlsx` leading-zero preservation, CP932, fuzzy dedup, consistent dummy + restore), Polar shows **1 / 3 activations**.
4. **Browser B (Incognito)**:
   - Activate the same `CCLK-...` key -> verify Polar shows **2 / 3 activations**.
   - Click **Deactivate** -> verify `POST /api/license/deactivate` (204) -> Polar drops to **1 / 3**.
5. **Browser A**:
   - Click **Deactivate** -> verify Polar drops to **0 / 3**.
6. **Cleanup (Mandatory)**:
   - Delete/archive the 100% test discount code in Polar.
   - Revoke/disable the test license key in Polar and confirm re-entering it fails with `INVALID_KEY`.
7. **Automated Live Smoke & WAF Check**:
   ```powershell
   node scripts/verify-live.mjs https://<your-domain> --check-redirect --test-waf
   ```
