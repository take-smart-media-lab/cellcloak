'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Encoding = require('../public/lib/encoding.js');
const Csv = require('../public/lib/csv.js');

describe('Encoding Engine', () => {
  it('encodes and auto-detects CP932 (Shift-JIS) Japanese text including Windows-31J symbols', () => {
    const original = '取引先名,金額,備考\r\n株式会社山田商事,¥1,250,000,①髙橋様〜テスト㈱';
    const encoded = Encoding.encodeCp932(original);
    assert.equal(encoded.unmappableCount, 0);
    assert.ok(encoded.bytes.length > 0);

    const decoded = Encoding.detectAndDecode(encoded.bytes, 'auto');
    assert.equal(decoded.encoding, 'shift-jis');
    assert.ok(decoded.text.includes('株式会社山田商事'));
    assert.ok(decoded.text.includes('①'));
    assert.ok(decoded.text.includes('㈱'));
    assert.ok(decoded.text.includes('髙橋様'));
  });

  it('reports unmappable characters gracefully when encoding CP932', () => {
    const encoded = Encoding.encodeCp932('日本語テスト🎉🚀');
    assert.equal(encoded.unmappableCount, 2);
    const decoded = Encoding.detectAndDecode(encoded.bytes, 'shift-jis');
    assert.equal(decoded.text, '日本語テスト??');
  });

  it('auto-detects UTF-8 with BOM and UTF-8 without BOM', () => {
    const bomBytes = Encoding.encodeUtf8Bom('氏名,住所\n田中太郎,東京都渋谷区');
    const bomRes = Encoding.detectAndDecode(bomBytes, 'auto');
    assert.equal(bomRes.encoding, 'utf-8-bom');
    assert.equal(bomRes.bom, true);
    assert.ok(bomRes.text.startsWith('氏名,住所'));

    const plainBytes = Encoding.encodeUtf8('会社名,電話\n株式会社テスト,03-1234-5678');
    const plainRes = Encoding.detectAndDecode(plainBytes, 'auto');
    assert.equal(plainRes.encoding, 'utf-8');
    assert.equal(plainRes.bom, false);
    assert.ok(plainRes.text.includes('株式会社テスト'));
  });

  it('auto-detects EUC-JP Japanese byte sequences accurately', () => {
    // "あいうえお、日本語テスト" in EUC-JP
    const eucBytes = new Uint8Array([
      0xa4, 0xa2, 0xa4, 0xa4, 0xa4, 0xa6, 0xa4, 0xa8, 0xa4, 0xaa, // あいうえお
      0xa1, 0xa2, // 、
      0xc6, 0xfc, 0xcb, 0xdc, 0xb8, 0xec, // 日本語
      0xa5, 0xc6, 0xa5, 0xb9, 0xa5, 0xc8, // テスト
    ]);
    const res = Encoding.detectAndDecode(eucBytes, 'auto');
    assert.equal(res.encoding, 'euc-jp');
    assert.equal(res.text, 'あいうえお、日本語テスト');

    // EUC-JP appearing AFTER >32KB of ASCII prefix must still be detected as euc-jp (not misclassified as shift-jis)
    const asciiPrefix = new Uint8Array(35000).fill(0x41); // 35KB of 'A'
    const combined = new Uint8Array(asciiPrefix.length + eucBytes.length);
    combined.set(asciiPrefix, 0);
    combined.set(eucBytes, asciiPrefix.length);
    const lateRes = Encoding.detectAndDecode(combined, 'auto');
    assert.equal(lateRes.encoding, 'euc-jp');
    assert.ok(lateRes.text.endsWith('あいうえお、日本語テスト'));
  });

  it('repairs macOS NFD decomposed dakuten and handakuten accurately', () => {
    const nfd = 'ハ\u3099ックアッフ\u309aとカ\u3099イト\u3099';
    const repaired = Encoding.repairNfd(nfd);
    assert.equal(repaired.text, 'バックアップとガイド');
    assert.equal(repaired.repairedCount, 4);
  });

  it('preserves all CP932 compatibility ideographs (神/福/塚/凞/蘒) and Å (U+212B) without silent NFC alteration or ? corruption', () => {
    // Mixed input with BOTH macOS NFD dakuten AND CP932 CJK compatibility ideographs + Angstrom sign
    const mixed = 'ハ\u3099ックアッフ\u309a,大\uFA10,\uFA19戸,\uFA1B田,\uFA15,\uFA20,\u212B';
    const repaired = Encoding.repairNfd(mixed);
    assert.equal(repaired.text, 'バックアップ,大\uFA10,\uFA19戸,\uFA1B田,\uFA15,\uFA20,\u212B');
    assert.equal(repaired.repairedCount, 2);

    const encMixed = Encoding.encodeCp932(mixed);
    assert.equal(encMixed.unmappableCount, 0);
    const decMixed = Encoding.decodeWithEncoding(encMixed.bytes, 'shift-jis');
    assert.equal(decMixed, 'バックアップ,大\uFA10,\uFA19戸,\uFA1B田,\uFA15,\uFA20,\u212B');

    // Exhaustive roundtrip check across EVERY valid 2-byte CP932 character
    const dec = new TextDecoder('shift_jis', { fatal: true });
    const seen = new Set();
    let checked = 0;
    for (let b1 = 0x81; b1 <= 0xfc; b1++) {
      if (b1 >= 0xa0 && b1 <= 0xdf) continue;
      for (let b2 = 0x40; b2 <= 0xfc; b2++) {
        if (b2 === 0x7f) continue;
        let ch;
        try {
          ch = dec.decode(new Uint8Array([b1, b2]));
        } catch (_e) {
          continue;
        }
        if (seen.has(ch)) continue;
        seen.add(ch);
        checked++;

        // repairNfd with an adjacent NFD kana must NOT mutate ch
        const nfdPair = Encoding.repairNfd(`カ\u3099${ch}`);
        assert.equal(nfdPair.text, `ガ${ch}`, `repairNfd altered U+${ch.codePointAt(0).toString(16).toUpperCase()}`);

        // encodeCp932 must encode ch with 0 unmappable and decode back to the EXACT same code point
        const enc = Encoding.encodeCp932(ch);
        assert.equal(enc.unmappableCount, 0, `encodeCp932 broke U+${ch.codePointAt(0).toString(16).toUpperCase()}`);
        const roundtrip = dec.decode(enc.bytes);
        assert.equal(roundtrip, ch, `CP932 roundtrip changed U+${ch.codePointAt(0).toString(16).toUpperCase()}`);
      }
    }
    assert.ok(checked > 7000, `Expected >7000 unique CP932 chars verified, got ${checked}`);
  });
});

describe('CSV Engine', () => {
  it('parses RFC 4180 CSV with quoted newlines and escaped quotes', () => {
    const raw = '名前,メモ\r\n"山田 ""社長"" 太郎","1行目\r\n2行目"\r\n佐藤,通常';
    const { grid, delimiter } = Csv.parseCsv(raw);
    assert.equal(delimiter, ',');
    assert.equal(grid.length, 3);
    assert.equal(grid[1][0], '山田 "社長" 太郎');
    assert.equal(grid[1][1], '1行目\r\n2行目');
  });

  it('auto-detects TSV tab delimiters', () => {
    const raw = 'ID\tName\tAmount\n001\tAlice\t1000\n002\tBob\t2000';
    const { grid, delimiter } = Csv.parseCsv(raw);
    assert.equal(delimiter, '\t');
    assert.equal(grid[1][0], '001');
    assert.equal(grid[2][2], '2000');
  });

  it('neutralizes CSV formula injection while preserving pure negative accounting numbers', () => {
    const grid = [
      ['項目', '値'],
      ['悪意式', '=CMD|\' /C calc\'!A0'],
      ['プラス式', '+SUM(A1:A2)'],
      ['アット式', '@IMPORTXML()'],
      ['マイナス式', '-1+2'],
      ['パイプ式', '|calc'],
      ['全角空白式', '\u3000=SUM(A1:A2)'],
      ['純負数', '-12500.50'],
      ['カンマ負数', '-1,250,000'],
    ];
    const out = Csv.stringifyCsv(grid, { formulaGuard: true });
    assert.ok(out.includes("'=CMD"));
    assert.ok(out.includes("'+SUM(A1:A2)"));
    assert.ok(out.includes("'@IMPORTXML()"));
    assert.ok(out.includes("'-1+2"));
    assert.ok(out.includes("'|calc"));
    assert.ok(out.includes("'\u3000=SUM(A1:A2)"));
    assert.ok(out.includes('\r\n純負数,-12500.50\r\n'));
    assert.ok(out.includes('\r\nカンマ負数,"-1,250,000"\r\n'));
  });

  it('generates clean GFM Markdown tables for AI chat pasting', () => {
    const md = Csv.gridToMarkdown([
      ['会社', 'メモ'],
      ['会社_001', 'A|B'],
    ]);
    assert.equal(md, '| 会社 | メモ |\n| --- | --- |\n| 会社_001 | A\\|B |');
  });
});
