# MaskSheet

100% ブラウザ完結（サーバー送信ゼロ・固定費 $0/月・外部解析Cookieゼロ）の日英バイリンガル CSV/Excel 文字化け修復・名寄せ ＆ 生成AI投入前の個人情報ダミー置換＆可逆復元ツール。

100% browser-only, zero-upload Japanese & English CSV/Excel mojibake repair, fuzzy deduplication, and reversible AI PII pseudonymization web app.

## Key Features

### Free ($0 · No Login Required)
- 1 file, up to 300 data rows
- Auto-detect & repair Shift-JIS (CP932), UTF-8 (BOM / no BOM), EUC-JP, UTF-16LE/BE
- macOS NFD → NFC dakuten/handakuten repair (`カ\u3099` → `ガ`)
- Whitespace trimming, empty row removal, line-break normalization, CSV formula injection guard
- Basic PII redaction (Email, Phone, Luhn-verified Credit Cards, API Keys/Secrets)
- UTF-8 BOM `.csv` export + 1-click Markdown (for AI chat) & TSV (for Excel) copy

### Pro ($7/month or $39 one-time · Up to 3 Devices via Polar)
- Unlimited rows & multi-file batch processing (+ Batch ZIP export)
- Japan business PII categories: Amounts (`¥`/`円`/`万円`/`$`), Japanese Invoice Registration (`T` + 13 digits) & Corporate/MyNumber, Postal Codes & 47-Prefecture Addresses, Company Names (`株式会社`/`(株)`/`㈱` etc.) & Honorific Names (`〇〇様`), Column Header Hint detection, Custom sensitive words
- **Consistent Reversible Dummy Replacement**: Maps entities consistently across rows and multiple files (`会社_001`, `人物_001様`, `T0000000000001`) + downloads a 100% local Mapping JSON for 1-click restoration of AI text/CSV/XLSX outputs
- Leading-zero-safe native `.xlsx` writer (`numFmtId="49"` explicit text format) & CP932 (Shift-JIS) encoder
- Fuzzy deduplication (`名寄せ`) normalizing Japanese corporate suffixes and kana variations (Merge / Remove / Mark)
- Saved Transform Recipes (local presets)

## Architecture & Security
- **Zero npm dependencies**: Pure Vanilla JS + HTML + CSS + Cloudflare Pages Functions — zero supply-chain bloat.
- **Strict CSP (`public/_headers`)**: `connect-src 'self'`, `script-src 'self'`, `style-src 'self'`, `frame-ancestors 'none'`.
- **Same-origin Polar License Proxy (`functions/api/license/[action].js`)**: Origin-checked, Organization ID server-pinned, Benefit UUID locked on both `/validate` and `/activate`.
- **Bilingual Legal Docs**: Privacy Policy, Terms of Service (capped liability, Polar MoR, no Japanese Qualified Invoice T-number), and Tokushoho (`public/legal/`).

## Local Testing

```bash
npm test
# Runs: node --test tests/*.test.js
```

## Deployment & Monetization

See [DEPLOYMENT.md](./DEPLOYMENT.md) for the Polar product setup, Cloudflare Pages deployment, and GitHub publishing checklist.
