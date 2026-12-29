#!/usr/bin/env node
/**
 * Live Production Smoke & Security Verification for CellCloak
 *
 * Usage:
 *   node scripts/verify-live.mjs https://cellcloak.pages.dev
 *   node scripts/verify-live.mjs https://cellcloak.app --check-redirect
 *   node scripts/verify-live.mjs https://cellcloak.app --test-waf
 */
'use strict';

const args = process.argv.slice(2);
const baseUrl = (args.find((a) => !a.startsWith('--')) || 'https://cellcloak.pages.dev').replace(/\/+$/, '');
const checkRedirect = args.includes('--check-redirect');
const testWaf = args.includes('--test-waf');

let failures = 0;

function pass(msg) {
  console.log(`  [PASS] ${msg}`);
}

function fail(msg) {
  failures++;
  console.error(`  [FAIL] ${msg}`);
}

async function run() {
  console.log(`\n=== CellCloak Live Verification: ${baseUrl} ===\n`);

  // 1. Pages & Security Headers
  const pages = ['/', '/guides/shift-jis-mojibake', '/legal/privacy', '/sitemap.xml', '/robots.txt', '/llms.txt'];
  for (const p of pages) {
    const res = await fetch(`${baseUrl}${p}`, { redirect: 'follow' });
    if (res.status === 200) pass(`GET ${p} -> 200 OK`);
    else fail(`GET ${p} -> expected 200, got ${res.status}`);

    if (p === '/') {
      const csp = res.headers.get('content-security-policy') || '';
      const hsts = res.headers.get('strict-transport-security') || '';
      const xfo = res.headers.get('x-frame-options') || '';
      const html = await res.text();

      if (csp.includes("connect-src 'self';")) pass("Strict CSP connect-src 'self'; present");
      else fail(`Missing strict connect-src 'self'; in CSP: ${csp}`);

      if (csp.includes("script-src 'self';")) pass("Strict CSP script-src 'self'; present");
      else fail(`Missing strict script-src 'self'; in CSP: ${csp}`);

      if (hsts.includes('max-age=31536000')) pass('HSTS header present');
      else fail(`Missing HSTS header: ${hsts}`);

      if (xfo.toUpperCase() === 'DENY') pass('X-Frame-Options: DENY present');
      else fail(`Missing X-Frame-Options: DENY (got: ${xfo})`);

      if (!/cloudflareinsights|cdn-cgi\/rum|googletagmanager|google-analytics/i.test(html)) {
        pass('Zero client-side analytics beacons / trackers in HTML');
      } else {
        fail('Detected analytics beacon/tracker script in HTML!');
      }
    }
  }

  // 2. License Proxy Security Checks
  const badOriginRes = await fetch(`${baseUrl}/api/license/validate`, {
    method: 'POST',
    headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'CCLK-TEST-1234' }),
  });
  if (badOriginRes.status === 403) pass('Proxy rejects foreign Origin with HTTP 403');
  else fail(`Proxy foreign Origin expected 403, got ${badOriginRes.status}`);

  const badKeyRes = await fetch(`${baseUrl}/api/license/validate`, {
    method: 'POST',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'a b!' }),
  });
  if (badKeyRes.status === 400) pass('Proxy rejects malformed key with HTTP 400');
  else fail(`Proxy malformed key expected 400, got ${badKeyRes.status}`);

  const notConfiguredProbe = await fetch(`${baseUrl}/api/license/validate`, {
    method: 'POST',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'CCLK-NONEXISTENT-0000' }),
  });
  if (notConfiguredProbe.status !== 503) {
    pass(`Proxy is configured (non-503 status=${notConfiguredProbe.status} for unknown key)`);
  } else {
    fail('Proxy returned 503 NOT_CONFIGURED! Check POLAR_ALLOWED_BENEFIT_IDS in wrangler.toml / Cloudflare.');
  }

  // 3. Optional pages.dev -> Custom Domain 301 & API WAF-bypass block check
  if (checkRedirect && !baseUrl.includes('cellcloak.pages.dev')) {
    const redirRes = await fetch('https://cellcloak.pages.dev/guides/shift-jis-mojibake', { redirect: 'manual' });
    const loc = redirRes.headers.get('location') || '';
    if (redirRes.status === 301 && loc === `${baseUrl}/guides/shift-jis-mojibake`) {
      pass(`cellcloak.pages.dev/guides/shift-jis-mojibake -> 301 -> ${loc}`);
    } else {
      fail(`Expected 301 to ${baseUrl}/guides/shift-jis-mojibake, got ${redirRes.status} -> ${loc}`);
    }

    const suiteRedir = await fetch('https://cellcloak.pages.dev/suite', { redirect: 'manual' });
    const suiteLoc = suiteRedir.headers.get('location') || '';
    if (suiteRedir.status === 301 && suiteLoc === 'https://takeappproject.com/') {
      pass(`cellcloak.pages.dev/suite -> 301 -> ${suiteLoc}`);
    } else {
      fail(`Expected 301 to https://takeappproject.com/, got ${suiteRedir.status} -> ${suiteLoc}`);
    }

    const hubRes = await fetch('https://takeappproject.com/', { redirect: 'manual' });
    const hubCsp = hubRes.headers.get('content-security-policy') || '';
    if (hubRes.status === 200 && hubCsp.includes("connect-src 'self';")) {
      pass('Studio Hub https://takeappproject.com/ -> 200 OK with strict CSP');
    } else {
      fail(`Studio Hub expected 200 + strict CSP, got ${hubRes.status} (${hubCsp})`);
    }

    const pagesApiRes = await fetch('https://cellcloak.pages.dev/api/license/validate', {
      method: 'POST',
      headers: { Origin: 'https://cellcloak.pages.dev', 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'CCLK-PROBE-1234' }),
    });
    if (pagesApiRes.status === 403) {
      pass('Direct cellcloak.pages.dev/api/license/* blocked with HTTP 403 (WAF bypass closed)');
    } else {
      fail(`Direct pages.dev API expected 403, got ${pagesApiRes.status}`);
    }
  }

  // 4. Optional WAF Rate Limiting burst check (run LAST!)
  if (testWaf) {
    console.log('\n  [INFO] Testing Cloudflare WAF Rate Limiting (12 rapid requests)...');
    let saw429 = false;
    for (let i = 0; i < 12; i++) {
      const r = await fetch(`${baseUrl}/api/license/validate`, {
        method: 'POST',
        headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'bad' }),
      });
      if (r.status === 429) {
        saw429 = true;
        pass(`WAF Rate Limiting triggered HTTP 429 on request #${i + 1}`);
        break;
      }
    }
    if (!saw429) {
      fail('WAF Rate Limiting did NOT trigger HTTP 429 after 12 rapid requests');
    }
  }

  console.log(`\n=== Result: ${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} FAILURE(S)`} ===\n`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
