'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

describe('Security, Privacy & Legal Static Compliance', () => {
  const publicFiles = walkFiles(path.join(ROOT, 'public'));

  it('contains zero analytics trackers, GA4, external CDN scripts, or inline style/script violations', () => {
    for (const file of publicFiles) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(/googletagmanager|gtag\(|google-analytics|fbq\(|clarity\.ms|hotjar|cloudflareinsights|cdn-cgi\/rum/i.test(content), false, `Tracker found in ${file}`);
      assert.equal(/https:\/\/fonts\.googleapis\.com|https:\/\/cdn\.jsdelivr|https:\/\/unpkg\.com/i.test(content), false, `External CDN found in ${file}`);
      if (file.endsWith('.html')) {
        assert.equal(/\sonclick=|\sonchange=|\sonload=/i.test(content), false, `Inline event handler in ${file}`);
        assert.equal(/\sstyle="/i.test(content), false, `Inline style attribute in ${file}`);
      }
      if (file.endsWith('.js')) {
        assert.equal(/\.innerHTML\s*=/.test(content), false, `Unsafe innerHTML assignment in ${file}`);
        assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(content), false, `Dynamic code eval in ${file}`);
      }
    }
  });

  it('ships strict CSP _headers blocking external network connections', () => {
    const headers = fs.readFileSync(path.join(ROOT, 'public', '_headers'), 'utf8');
    assert.ok(headers.includes("connect-src 'self';"), 'connect-src must be strictly self;');
    assert.ok(headers.includes("script-src 'self';"), 'script-src must be strictly self;');
    assert.ok(headers.includes("style-src 'self';"), 'style-src must be strictly self;');
    assert.equal(/cloudflareinsights/i.test(headers), false, 'CSP must never whitelist cloudflareinsights');
    assert.ok(headers.includes('X-Frame-Options: DENY'));
  });

  it('contains required legal disclosures in Privacy, Terms, and Tokushoho', () => {
    const privacy = fs.readFileSync(path.join(ROOT, 'public', 'legal', 'privacy.html'), 'utf8');
    const terms = fs.readFileSync(path.join(ROOT, 'public', 'legal', 'terms.html'), 'utf8');
    const tokusho = fs.readFileSync(path.join(ROOT, 'public', 'legal', 'tokushoho.html'), 'utf8');

    assert.ok(privacy.includes('take.app.support@gmail.com'));
    assert.ok(privacy.includes('Polar'));
    assert.ok(privacy.includes('Privacy Policy'));

    assert.ok(terms.includes('Merchant of Record'));
    assert.ok(terms.includes('適格請求書'));
    assert.ok(terms.includes('12 ヶ月間'));
    assert.ok(terms.includes('Terms of Service'));

    assert.ok(tokusho.includes('Take'));
    assert.ok(tokusho.includes('請求があった場合、遅滞なく電子メールにて開示いたします'));
    assert.ok(tokusho.includes('適格請求書（インボイスT番号）の発行には対応しておりません'));
    assert.ok(tokusho.includes('take.app.support@gmail.com'));
  });

  it('keeps production ALLOW_LOCAL_DEMO_PRO disabled, locks CellCloak Benefit UUID, and embeds zero secrets', () => {
    const config = require('../public/lib/config.js');
    assert.equal(config.ALLOW_LOCAL_DEMO_PRO, false);
    assert.equal(config.ORGANIZATION_ID, 'fc5a4ef2-5b61-4fc8-bb34-9f2eedcd2a0a');
    assert.deepEqual(config.ALLOWED_BENEFIT_IDS, ['dd2e9603-904d-4f94-883a-4b09a3b7dc53']);
    assert.ok(config.CHECKOUT_URL_MONTHLY.startsWith('https://buy.polar.sh/'));
    assert.ok(config.CHECKOUT_URL_LIFETIME.startsWith('https://buy.polar.sh/'));
    assert.equal(config.CHECKOUT_MULTI_PLAN, true);
    const indexHtml = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    for (const id of ['buyMonthlyLink', 'buyLifetimeLink', 'modalBuyMonthlyLink', 'modalBuyLifetimeLink']) {
      assert.ok(
        indexHtml.includes(`id="${id}" href="${config.CHECKOUT_URL_MONTHLY}"`),
        `Checkout CTA #${id} must match configured Polar URL`
      );
    }
    for (const file of walkFiles(ROOT)) {
      if (file.includes('tests')) continue;
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(/polar_oat_[A-Za-z0-9]+|sk_live_[A-Za-z0-9]+|ghp_[A-Za-z0-9]+/.test(content), false, `Secret pattern in ${file}`);
      assert.equal(/mask\s*sheet/i.test(content), false, `Old colliding brand name found in ${file}`);
    }
  });

  it('verifies every DOM ID in app.js exists in index.html and every data-i18n key exists in both JA & EN', () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const app = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    const i18n = require('../public/lib/i18n.js');

    const idsInApp = [...new Set([...app.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]))];
    const missingIds = idsInApp.filter((id) => !html.includes(`id="${id}"`));
    assert.deepEqual(missingIds, [], `Missing DOM IDs in index.html: ${missingIds.join(', ')}`);

    const i18nKeys = [
      ...new Set([
        ...[...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]),
        ...[...html.matchAll(/data-i18n-placeholder="([^"]+)"/g)].map((m) => m[1]),
      ]),
    ];
    for (const key of i18nKeys) {
      assert.ok(i18n.MESSAGES.ja[key] !== undefined, `Missing JA i18n key: ${key}`);
      assert.ok(i18n.MESSAGES.en[key] !== undefined, `Missing EN i18n key: ${key}`);
    }

    // Verify SEO / OGP assets and zero katakana brand typo
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'robots.txt')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'sitemap.xml')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'llms.txt')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'guides', 'shift-jis-mojibake.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'guides', 'leading-zero-excel.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'guides', 'mac-dakuten-nfd.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'guides', 'chatgpt-csv-masking.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'guides', 'csv-nayose-dedup.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'guides', 'invoice-pii-masking.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'en', 'index.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'security-sheet.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'assets', 'take-security-sheet.pdf')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'assets', 'og-card.jpg')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'assets', 'suite-og.jpg')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', '404.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'suite.html')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'suite.js')));

    // Regression guard: prevent undefined CONFIG.* ReferenceError in app.js (Config is PascalCase)
    assert.equal(/\bCONFIG\./.test(app), false, 'app.js must use Config.*, never undefined CONFIG.*');
    const secSheet = fs.readFileSync(path.join(ROOT, 'public', 'security-sheet.html'), 'utf8');
    assert.ok(secSheet.includes('property="og:image"'), 'security-sheet.html must include OGP tags');

    // Verify suite.html semantic landmarks and 100% JA/EN i18n parity
    const suiteHtml = fs.readFileSync(path.join(ROOT, 'public', 'suite.html'), 'utf8');
    const suiteI18n = require('../public/suite.js');
    assert.ok(suiteHtml.includes('<main id="main-content">'));
    assert.ok(suiteHtml.includes('RedacTab'));
    assert.equal(/MaskClean/i.test(suiteHtml), false, 'Old brand MaskClean must not remain in suite.html');
    assert.equal(/MaskClean/i.test(JSON.stringify(suiteI18n.MESSAGES)), false, 'Old brand MaskClean must not remain in suite.js');
    assert.ok(suiteHtml.includes('https://chromewebstore.google.com/detail/cnlnbhmpcfghhdedkeccnibonbicehne'));
    assert.equal(suiteHtml.includes('cninbhmpcfghhdedkeccnibonbicehne'), false, 'Typo CWS ID must not appear');
    assert.ok(suiteHtml.includes('https://chromewebstore.google.com/detail/mgdcdobidefoabakinpnknbeddonmelp'));
    assert.equal(suiteHtml.includes('セルクローク'), false);
    const suiteKeys = [...new Set([...suiteHtml.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]))];
    assert.ok(suiteKeys.length >= 25);
    for (const key of suiteKeys) {
      assert.ok(suiteI18n.MESSAGES.ja[key] !== undefined, `Missing suite JA i18n key: ${key}`);
      assert.ok(suiteI18n.MESSAGES.en[key] !== undefined, `Missing suite EN i18n key: ${key}`);
    }
    assert.ok(html.includes('property="og:image"'));
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"'));
    assert.ok(html.includes('name="twitter:creator" content="@Takeappproject"'));
    assert.ok(html.includes('https://x.com/Takeappproject'));
    assert.equal(html.includes('セルクローク'), false);

    // Pretty URLs: sitemap.xml and canonical links must not end in .html (prevents Cloudflare Pages 308 loop)
    const sitemap = fs.readFileSync(path.join(ROOT, 'public', 'sitemap.xml'), 'utf8');
    assert.equal(/\.html<\/loc>/.test(sitemap), false, 'sitemap.xml must use extensionless Pretty URLs');
    for (const rel of ['suite.html', 'guides/shift-jis-mojibake.html', 'guides/leading-zero-excel.html', 'guides/mac-dakuten-nfd.html', 'guides/chatgpt-csv-masking.html', 'legal/privacy.html', 'legal/terms.html', 'legal/tokushoho.html']) {
      const doc = fs.readFileSync(path.join(ROOT, 'public', rel), 'utf8');
      const canonMatch = doc.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i);
      assert.ok(canonMatch, `Missing canonical tag in ${rel}`);
      assert.equal(canonMatch[1].endsWith('.html'), false, `Canonical in ${rel} must not end in .html`);
    }

    // SEO crawler locale stability: US-locale crawlers (navigator.language = 'en-US') must still render JA by default
    assert.equal(i18n.detectLocale(), 'ja');
    assert.equal(suiteI18n.detectLocale ? suiteI18n.detectLocale() : 'ja', 'ja');

    // Custom domain cutover guard: zero legacy pages.dev or github.io links in public/
    for (const file of publicFiles) {
      if (!/\.(html|js|xml|txt)$/.test(file)) continue;
      const body = fs.readFileSync(file, 'utf8');
      assert.equal(/cellcloak\.pages\.dev/i.test(body), false, `Legacy cellcloak.pages.dev left in ${file}`);
      assert.equal(/take-smart-media-lab\.github\.io/i.test(body), false, `Legacy github.io URL left in ${file}`);
    }
  });
});
