'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const XlsxWriter = require('../public/lib/xlsx-writer.js');
const XlsxReader = require('../public/lib/xlsx-reader.js');

describe('Zero-Dependency Native Excel (.xlsx) Writer & Reader', () => {
  it('preserves leading zeros, long IDs, and Japanese text across write -> read roundtrip', async () => {
    const grid = [
      ['社員番号', '郵便番号', '電話番号', '長桁コード', '金額', '会社名'],
      ['00123', '012-3456', '09012345678', '1234567890123456', '125000', '株式会社テスト & Co. <A>'],
      ['00001', '001-0001', '03-1234-5678', '9999888877776666', '-500.5', '合同会社サクラ'],
    ];

    const bytes = XlsxWriter.buildTableXlsx([{ name: '売上データ', grid }], { hasHeader: true });
    assert.ok(bytes instanceof Uint8Array);
    // ZIP signature PK\x03\x04
    assert.equal(bytes[0], 0x50);
    assert.equal(bytes[1], 0x4b);

    // Inspect raw sheet1.xml to ensure leading-zero cells use explicit Text style s="2" (numFmtId="49")
    const entries = await XlsxReader.readZipEntries(bytes);
    const sheetEntry = entries.get('xl/worksheets/sheet1.xml');
    assert.ok(sheetEntry);
    const sheetXml = new TextDecoder().decode(sheetEntry.compressed);
    assert.ok(sheetXml.includes('<c r="A2" t="inlineStr" s="2"><is><t xml:space="preserve">00123</t></is></c>'));
    assert.ok(sheetXml.includes('<c r="C2" t="inlineStr" s="2"><is><t xml:space="preserve">09012345678</t></is></c>'));
    assert.ok(sheetXml.includes('<c r="D2" t="inlineStr" s="2"><is><t xml:space="preserve">1234567890123456</t></is></c>'));
    // Pure safe number becomes numeric cell s="3"
    assert.ok(sheetXml.includes('<c r="E2" t="n" s="3"><v>125000</v></c>'));

    // Roundtrip parse via XlsxReader
    const parsed = await XlsxReader.parseXlsx(bytes);
    assert.equal(parsed.sheets.length, 1);
    assert.equal(parsed.sheets[0].name, '売上データ');
    assert.deepEqual(parsed.sheets[0].grid, grid);
  });

  it('reads Deflate-compressed .xlsx files (method 8) with sharedStrings and Excel date serials', async () => {
    const encoder = new TextEncoder();
    const files = [
      {
        name: 'xl/workbook.xml',
        data: encoder.encode(
          '<?xml version="1.0" encoding="UTF-8"?>' +
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          '<sheets><sheet name="SheetA" sheetId="1" r:id="rId1"/></sheets></workbook>'
        ),
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: encoder.encode(
          '<?xml version="1.0" encoding="UTF-8"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
          '</Relationships>'
        ),
      },
      {
        name: 'xl/sharedStrings.xml',
        data: encoder.encode(
          '<?xml version="1.0" encoding="UTF-8"?>' +
          '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>日付</t></si><si><t>顧客</t></si><si><r><t>山田</t></r><r><t>太郎</t></r></si></sst>'
        ),
      },
      {
        name: 'xl/styles.xml',
        data: encoder.encode(
          '<?xml version="1.0" encoding="UTF-8"?>' +
          '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
          '<cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'
        ),
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: encoder.encode(
          '<?xml version="1.0" encoding="UTF-8"?>' +
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
          '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
          '<row r="2"><c r="A2" s="1"><v>46023</v></c><c r="B2" t="s"><v>2</v></c></row>' +
          '</sheetData></worksheet>'
        ),
      },
    ];

    // Build a Deflate-compressed (method=8) ZIP archive manually
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    for (const f of files) {
      const nameBytes = encoder.encode(f.name);
      const compressed = new Uint8Array(zlib.deflateRawSync(f.data));
      const crc = XlsxWriter.crc32(f.data);

      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(8, 8, true); // Deflate
      lv.setUint32(14, crc, true);
      lv.setUint32(18, compressed.length, true);
      lv.setUint32(22, f.data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lh.set(nameBytes, 30);
      localParts.push(lh, compressed);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(10, 8, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, compressed.length, true);
      cv.setUint32(24, f.data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      centralParts.push(ch);
      offset += lh.length + compressed.length;
    }
    const cdSize = centralParts.reduce((a, p) => a + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);

    const zipBytes = new Uint8Array(offset + cdSize + 22);
    let pos = 0;
    for (const p of [...localParts, ...centralParts, eocd]) {
      zipBytes.set(p, pos);
      pos += p.length;
    }

    const parsed = await XlsxReader.parseXlsx(zipBytes);
    assert.equal(parsed.sheets[0].name, 'SheetA');
    assert.equal(parsed.sheets[0].grid[0][0], '日付');
    assert.equal(parsed.sheets[0].grid[1][0], '2026-01-01');
    assert.equal(parsed.sheets[0].grid[1][1], '山田太郎');
  });

  it('handles reordered sheet rels, yyyy/mm/dd custom dates, Japanese furigana <rPh>, self-closing <row/>, and formula guard', async () => {
    const encoder = new TextEncoder();
    const entries = [
      {
        name: 'xl/workbook.xml',
        data: encoder.encode(
          '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          '<sheets><sheet name="2026/売上" sheetId="1" r:id="rId9"/></sheets></workbook>'
        ),
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: encoder.encode(
          '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet7.xml"/>' +
          '</Relationships>'
        ),
      },
      {
        name: 'xl/sharedStrings.xml',
        data: encoder.encode(
          '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
          '<si><t>山田太郎</t><rPh sb="0" eb="2"><t>ヤマダ</t></rPh><rPh sb="2" eb="4"><t>タロウ</t></rPh></si></sst>'
        ),
      },
      {
        name: 'xl/styles.xml',
        data: encoder.encode(
          '<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
          '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy/mm/dd"/></numFmts>' +
          '<cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>'
        ),
      },
      {
        name: 'xl/worksheets/sheet7.xml',
        data: encoder.encode(
          '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
          '<row r="1"><c r="A1" t="s"><v>0</v></c></row>' +
          '<row r="2"/>' +
          '<row r="3"><c r="A3" s="1"><v>46023</v></c></row>' +
          '</sheetData></worksheet>'
        ),
      },
    ];
    const zipBytes = XlsxWriter.buildZip(entries);
    const parsed = await XlsxReader.parseXlsx(zipBytes);
    assert.equal(parsed.sheets[0].name, '2026/売上');
    assert.equal(parsed.sheets[0].grid[0][0], '山田太郎'); // Furigana stripped!
    assert.equal(parsed.sheets[0].grid[1][0], ''); // Self-closing row preserved cleanly
    assert.equal(parsed.sheets[0].grid[2][0], '2026-01-01'); // yyyy/mm/dd custom date parsed!

    // Verify formula guard in writer
    const guardedBytes = XlsxWriter.buildTableXlsx([['Col'], ['=CMD|calc'], ['|pipe'], ['\u3000=SUM(A1)']], { formulaGuard: true });
    const guardedParsed = await XlsxReader.parseXlsx(guardedBytes);
    assert.equal(guardedParsed.sheets[0].grid[1][0], "'=CMD|calc");
    assert.equal(guardedParsed.sheets[0].grid[2][0], "'|pipe");
    assert.equal(guardedParsed.sheets[0].grid[3][0], "'\u3000=SUM(A1)");
  });

  it('handles Mac Excel date1904, uppercase ZIP entry names, multi-sheet tabSelected, and 32767-char truncation after formula guard', async () => {
    const encoder = new TextEncoder();
    // 1. Uppercase ZIP entry names + date1904="1"
    const entries = [
      {
        name: 'XL/WORKBOOK.XML',
        data: encoder.encode(
          '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          '<workbookPr date1904="1"/><sheets><sheet name="MacSheet" sheetId="1" r:id="rId1"/></sheets></workbook>'
        ),
      },
      {
        name: 'XL/_RELS/WORKBOOK.XML.RELS',
        data: encoder.encode(
          '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/Sheet1.xml"/>' +
          '</Relationships>'
        ),
      },
      {
        name: 'XL/STYLES.XML',
        data: encoder.encode(
          '<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
          '<cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'
        ),
      },
      {
        name: 'XL/WORKSHEETS/SHEET1.XML',
        data: encoder.encode(
          '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
          '<row r="1"><c r="A1" s="1"><v>44561</v></c></row>' +
          '</sheetData></worksheet>'
        ),
      },
    ];
    const macParsed = await XlsxReader.parseXlsx(XlsxWriter.buildZip(entries));
    assert.equal(macParsed.sheets[0].grid[0][0], '2026-01-01');

    // 2. Multi-sheet writer sets tabSelected="1" ONLY on the first sheet
    const multiBytes = XlsxWriter.buildTableXlsx([
      { name: 'First', grid: [['A'], ['1']] },
      { name: 'Second', grid: [['B'], ['2']] },
    ]);
    const multiEntries = await XlsxReader.readZipEntries(multiBytes);
    const s1Xml = new TextDecoder().decode(multiEntries.get('xl/worksheets/sheet1.xml').compressed);
    const s2Xml = new TextDecoder().decode(multiEntries.get('xl/worksheets/sheet2.xml').compressed);
    assert.ok(s1Xml.includes('tabSelected="1"'));
    assert.equal(s2Xml.includes('tabSelected="1"'), false);

    // 3. Formula guard applied BEFORE 32,767-char truncation so output stays <= 32,767 chars
    const longFormula = '=' + 'A'.repeat(32766);
    const longBytes = XlsxWriter.buildTableXlsx([['Col'], [longFormula]], { formulaGuard: true });
    const longParsed = await XlsxReader.parseXlsx(longBytes);
    assert.equal(longParsed.sheets[0].grid[1][0].length, 32767);
    assert.ok(longParsed.sheets[0].grid[1][0].startsWith("'=AAA"));
  });
});
