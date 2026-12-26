# MaskSheet Deployment & Monetization Runbook

## 1. Polar Product & License Benefit Setup

Organization ID (already pinned in `public/lib/config.js` and `wrangler.toml`):
`fc5a4ef2-5b61-4fc8-bb34-9f2eedcd2a0a`

1. In the Polar Dashboard, create two Products for **MaskSheet**:
   - **MaskSheet Pro Monthly**: `$7 / month` (Recurring)
   - **MaskSheet Pro Lifetime**: `$39` (One-time)
2. Create a **License Key Benefit** specifically for MaskSheet:
   - Prefix: `MSKS`
   - Limit Activations: `3`
   - Attach this Benefit to BOTH MaskSheet Monthly and Lifetime products (or attach one Benefit per product and list both UUIDs comma-separated).
3. Copy the **Benefit UUID(s)** and **Checkout URLs** from Polar and update:
   - `public/lib/config.js`:
     - `ALLOWED_BENEFIT_IDS: ['<YOUR_MASKSHEET_BENEFIT_UUID>']`
     - `CHECKOUT_URL_MONTHLY: 'https://buy.polar.sh/...'`
     - `CHECKOUT_URL_LIFETIME: 'https://buy.polar.sh/...'`
4. Verify `ALLOW_LOCAL_DEMO_PRO: false` stays `false` in `public/lib/config.js`.

## 2. Push to GitHub (`take-smart-media-lab`)

Local git author is already locked to `Take <take-smart-media-lab@users.noreply.github.com>`.

```powershell
# Verify commit author before pushing
git log -1 --format="%an <%ae>"

# Create a private or public repo named `masksheet` under take-smart-media-lab, then push:
git remote add origin https://github.com/take-smart-media-lab/masksheet.git
git branch -M main
git push -u origin main
```

## 3. Deploy on Cloudflare Pages ($0/month Free Tier)

1. Open **Cloudflare Dashboard -> Workers & Pages -> Create -> Pages -> Connect to Git**.
2. Select `take-smart-media-lab/masksheet`.
3. Build settings:
   - Framework preset: `None`
   - Build command: *(leave empty — zero build step!)*
   - Build output directory: `public`
   - Cloudflare Pages automatically detects and deploys `functions/api/license/[action].js`!
4. Set **Environment Variables** (Production & Preview):
   - `POLAR_ORGANIZATION_ID` = `fc5a4ef2-5b61-4fc8-bb34-9f2eedcd2a0a`
   - `POLAR_ALLOWED_BENEFIT_IDS` = `<YOUR_MASKSHEET_BENEFIT_UUID>` *(comma-separated if multiple)*
   - `ALLOWED_ORIGINS` *(optional, only if you map multiple custom domains)* = `https://masksheet.app`
5. Click **Save and Deploy**.

## 4. Pre-Launch Verification Checklist

- [ ] Run `npm test` (all 34+ tests pass).
- [ ] Open deployed URL in Chrome DevTools -> **Network tab** -> click "サンプルデータで試す" -> verify **ZERO** outgoing network requests occur during file parsing, cleaning, PII replacement, or export.
- [ ] Verify **Console** shows zero CSP violations (`connect-src 'self'`, `script-src 'self'`, `style-src 'self'`).
- [ ] Test a wrong-product Polar license key -> verify it returns `WRONG_PRODUCT` and does NOT consume an activation slot.
- [ ] Test a valid MaskSheet Polar license key -> verify activation, Pro features unlock (`.xlsx`, `CP932`, Fuzzy Dedup, Consistent Dummy + Restore), and deactivation frees the slot cleanly.
- [ ] Verify `/legal/privacy.html`, `/legal/terms.html`, and `/legal/tokushoho.html` load cleanly on both JA and EN sections.
