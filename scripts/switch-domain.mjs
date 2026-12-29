#!/usr/bin/env node
/**
 * One-command custom domain migration script for CellCloak + Take sister LPs.
 *
 * Usage:
 *   node scripts/switch-domain.mjs https://cellcloak.app --dry-run
 *   node scripts/switch-domain.mjs https://cellcloak.app
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const rawOrigin = args.find((a) => !a.startsWith('--'));

if (!rawOrigin || !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(rawOrigin.replace(/\/+$/, ''))) {
  console.error('Usage: node scripts/switch-domain.mjs https://<custom-domain> [--dry-run]');
  process.exit(1);
}

const newOrigin = rawOrigin.replace(/\/+$/, '').toLowerCase();
const newHost = new URL(newOrigin).hostname;
const oldOrigin = 'https://cellcloak.pages.dev';
const oldHost = 'cellcloak.pages.dev';

const ROOT = path.resolve(__dirname, '..');

const TARGET_FILES = [
  path.join(ROOT, 'public', 'lib', 'config.js'),
  path.join(ROOT, 'public', 'app.js'),
  path.join(ROOT, 'public', 'index.html'),
  path.join(ROOT, 'public', 'suite.html'),
  path.join(ROOT, 'public', 'robots.txt'),
  path.join(ROOT, 'public', 'sitemap.xml'),
  path.join(ROOT, 'public', 'llms.txt'),
  path.join(ROOT, 'public', 'guides', 'shift-jis-mojibake.html'),
  path.join(ROOT, 'public', 'guides', 'leading-zero-excel.html'),
  path.join(ROOT, 'public', 'guides', 'mac-dakuten-nfd.html'),
  path.join(ROOT, 'public', 'guides', 'chatgpt-csv-masking.html'),
  path.join(ROOT, 'public', 'legal', 'privacy.html'),
  path.join(ROOT, 'public', 'legal', 'terms.html'),
  path.join(ROOT, 'public', 'legal', 'tokushoho.html'),
  // Sister LPs (if present on local machine)
  'C:\\Projects\\MaskClean\\guideclean-site\\index.html',
  'C:\\Projects\\MaskClean\\guideclean-site\\llms.txt',
  'C:\\Projects\\MaskClean\\guideclean-project\\guideclean-extension\\docs\\index.html',
  'C:\\Projects\\MaskClean\\guideclean-project\\guideclean-extension\\docs\\llms.txt',
  'C:\\Projects\\MaskClean\\maskclean-site\\index.html',
  'C:\\Projects\\MaskClean\\maskclean-site\\llms.txt',
  'C:\\Projects\\MaskClean\\maskclean-full-project\\maskclean-extension\\docs\\index.html',
  'C:\\Projects\\MaskClean\\maskclean-full-project\\maskclean-extension\\docs\\llms.txt',
];

let changedFiles = 0;

for (const file of TARGET_FILES) {
  if (!fs.existsSync(file)) continue;
  const orig = fs.readFileSync(file, 'utf8');
  let next = orig
    .split(encodeURIComponent(`${oldOrigin}/`)).join(encodeURIComponent(`${newOrigin}/`))
    .split(oldOrigin).join(newOrigin)
    .split(oldHost).join(newHost);

  if (next !== orig) {
    changedFiles++;
    console.log(`${dryRun ? '[DRY-RUN] Would update' : 'Updated'}: ${file}`);
    if (!dryRun) {
      fs.writeFileSync(file, next, 'utf8');
    }
  }
}

// Update wrangler.toml CANONICAL_ORIGIN + ALLOWED_ORIGINS
const wranglerPath = path.join(ROOT, 'wrangler.toml');
if (fs.existsSync(wranglerPath)) {
  const orig = fs.readFileSync(wranglerPath, 'utf8');
  let next = orig
    .replace(/^#?\s*CANONICAL_ORIGIN\s*=.*$/m, `CANONICAL_ORIGIN = "${newOrigin}"`)
    .replace(/^#?\s*ALLOWED_ORIGINS\s*=.*$/m, `ALLOWED_ORIGINS = "${newOrigin}"`);
  if (next !== orig) {
    changedFiles++;
    console.log(`${dryRun ? '[DRY-RUN] Would update' : 'Updated'}: ${wranglerPath}`);
    if (!dryRun) {
      fs.writeFileSync(wranglerPath, next, 'utf8');
    }
  }
}

console.log(`\nDone (${dryRun ? 'DRY RUN' : 'APPLIED'}): ${changedFiles} file(s) targeted for ${newOrigin}`);
if (!dryRun) {
  console.log('Next steps: run `npm test`, verify `git diff`, commit & push CellCloak + sister LP repos.');
}
