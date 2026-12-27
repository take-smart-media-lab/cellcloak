/**
 * CellCloak Zero-Dependency Native Excel (.xlsx) & ZIP Writer
 *
 * Adapted from proven zero-dep OOXML & Store-mode ZIP builder.
 * Highlights:
 * - Preserves leading zeros (00123, 090-1234-5678, 012-3456, 16-digit IDs, T-numbers)
 *   using explicit Excel text format (@, numFmtId="49") + inlineStr cells.
 * - Neutralizes Excel formula injection on string cells automatically.
 * - Freezes header row, enables AutoFilter, and auto-calculates CJK-aware column widths.
 * - Exposes buildZip() for multi-file batch ZIP downloads.
 */
(function (root) {
  'use strict';

  const encoder = new TextEncoder();

  // ---- CRC-32 Table ----
  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  // ---- Store-Mode ZIP Writer ----
  function buildZip(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    const now = new Date();
    const dosTime =
      ((now.getHours() & 0x1f) << 11) |
      ((now.getMinutes() & 0x3f) << 5) |
      ((now.getSeconds() >> 1) & 0x1f);
    const dosDate =
      (((Math.max(now.getFullYear(), 1980) - 1980) & 0x7f) << 9) |
      (((now.getMonth() + 1) & 0x0f) << 5) |
      (now.getDate() & 0x1f);

    for (const entry of entries) {
      const nameBytes = encoder.encode(entry.name);
      const data = entry.data instanceof Uint8Array ? entry.data : encoder.encode(String(entry.data));
      const crc = crc32(data);
      const size = data.length;

      const localHeader = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      lv.setUint16(8, 0, true); // Store
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      localParts.push(localHeader, data);

      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(centralHeader.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      centralHeader.set(nameBytes, 46);

      centralParts.push(centralHeader);
      offset += localHeader.length + data.length;
    }

    const centralOffset = offset;
    let centralSize = 0;
    for (const part of centralParts) centralSize += part.length;

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, centralOffset, true);
    ev.setUint16(20, 0, true);

    const out = new Uint8Array(centralOffset + centralSize + eocd.length);
    let pos = 0;
    for (const p of localParts) {
      out.set(p, pos);
      pos += p.length;
    }
    for (const p of centralParts) {
      out.set(p, pos);
      pos += p.length;
    }
    out.set(eocd, pos);
    return out;
  }

  function escapeXml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
  }

  function colIndexToLetters(colIndex) {
    let n = colIndex + 1;
    let letters = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      letters = String.fromCharCode(65 + rem) + letters;
      n = Math.floor((n - 1) / 26);
    }
    return letters;
  }

  function sanitizeSheetName(name, fallbackIndex, usedNames) {
    let clean = String(name || `Sheet${fallbackIndex}`)
      .replace(/[:\\/?*[\]]/g, '_')
      .trim()
      .slice(0, 31);
    if (!clean) clean = `Sheet${fallbackIndex}`;
    let candidate = clean;
    let suffix = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      const tail = `_${suffix++}`;
      candidate = clean.slice(0, 31 - tail.length) + tail;
    }
    usedNames.add(candidate.toLowerCase());
    return candidate;
  }

  function shouldKeepAsText(str, allText) {
    if (allText) return true;
    if (str === '') return true;
    // Preserve leading zeros like "00123", "09012345678", "01"
    if (/^0\d+$/.test(str)) return true;
    // Preserve numbers longer than 15 digits (Excel IEEE 754 precision ceiling -> scientific notation corruption!)
    if (/^-?\d{16,}$/.test(str)) return true;
    // Check if strictly safe finite number (no leading zero unless "0" or "0.xxx")
    if (/^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/.test(str)) {
      const num = Number(str);
      if (Number.isFinite(num)) return false;
    }
    return true;
  }

  function visualWidth(str) {
    let w = 0;
    const s = String(str == null ? '' : str);
    const firstLine = s.split(/\r?\n/)[0] || '';
    for (let i = 0; i < firstLine.length; i++) {
      w += firstLine.charCodeAt(i) > 0x7f ? 2 : 1;
    }
    return w;
  }

  function needsFormulaGuard(str) {
    if (!str || typeof str !== 'string') return false;
    const firstCode = str.charCodeAt(0);
    if (firstCode <= 0x1f) return true;
    const trimmedStart = str.replace(/^[\x00-\x20\u00a0\u3000]+/, '');
    const lead = trimmedStart[0];
    if (!lead) return false;
    if (lead === '=' || lead === '+' || lead === '@' || lead === '|') return true;
    if (lead === '-') {
      if (/^-\d{1,3}(?:,\d{3})*(?:\.\d+)?$/.test(trimmedStart) || /^-\d+(?:\.\d+)?$/.test(trimmedStart)) {
        return false;
      }
      return true;
    }
    return false;
  }

  function buildWorksheetXml(grid, options) {
    const opts = options || {};
    const hasHeader = opts.hasHeader !== false;
    const allText = opts.allText === true;
    const formulaGuard = opts.formulaGuard !== false;
    const freezeHeader = opts.freezeHeader !== false && hasHeader && grid.length > 1;
    const tabSelected = opts.tabSelected !== false;
    const rows = Array.isArray(grid) ? grid : [];

    let maxCols = 0;
    for (let r = 0; r < rows.length; r++) {
      if (rows[r].length > maxCols) maxCols = rows[r].length;
    }
    if (maxCols === 0) maxCols = 1;

    const colWidths = new Array(maxCols).fill(10);
    const sampleLimit = Math.min(rows.length, 300);
    for (let r = 0; r < sampleLimit; r++) {
      const row = rows[r];
      for (let c = 0; c < row.length; c++) {
        const w = Math.min(54, Math.max(10, visualWidth(row[c]) + 4));
        if (w > colWidths[c]) colWidths[c] = w;
      }
    }

    const colXml = colWidths
      .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
      .join('');

    const rowXmlParts = new Array(rows.length);
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const rowNum = r + 1;
      const isHeader = hasHeader && r === 0;
      const cellParts = new Array(row.length);

      for (let c = 0; c < row.length; c++) {
        const ref = `${colIndexToLetters(c)}${rowNum}`;
        const raw = row[c] == null ? '' : String(row[c]);
        // Apply Formula Guard BEFORE 32,767-char truncation so Excel's cell length ceiling is never exceeded
        const preGuarded = formulaGuard && needsFormulaGuard(raw) ? "'" + raw : raw;
        const guardedText = preGuarded.slice(0, 32767);
        const safeText = raw.slice(0, 32767);

        if (isHeader) {
          cellParts[c] = `<c r="${ref}" t="inlineStr" s="1"><is><t xml:space="preserve">${escapeXml(guardedText)}</t></is></c>`;
        } else if (shouldKeepAsText(safeText, allText)) {
          // Style 2: explicit Text format (@, numFmtId="49") so Excel NEVER strips leading zeros
          cellParts[c] = `<c r="${ref}" t="inlineStr" s="2"><is><t xml:space="preserve">${escapeXml(guardedText)}</t></is></c>`;
        } else {
          // Style 3: General numeric cell
          cellParts[c] = `<c r="${ref}" t="n" s="3"><v>${safeText}</v></c>`;
        }
      }

      const rowAttr = isHeader ? ` r="${rowNum}" ht="24" customHeight="1"` : ` r="${rowNum}"`;
      rowXmlParts[r] = `<row${rowAttr}>${cellParts.join('')}</row>`;
    }

    const paneXml = freezeHeader
      ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>`
      : '';
    const autoFilterXml =
      hasHeader && rows.length > 0
        ? `<autoFilter ref="A1:${colIndexToLetters(maxCols - 1)}${rows.length}"/>`
        : '';

    const tabSelAttr = tabSelected ? ' tabSelected="1"' : '';
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<sheetViews><sheetView${tabSelAttr} workbookViewId="0">${paneXml}</sheetView></sheetViews>` +
        `<sheetFormatPr defaultRowHeight="20"/>` +
        `<cols>${colXml}</cols>` +
        `<sheetData>${rowXmlParts.join('')}</sheetData>` +
        autoFilterXml +
      `</worksheet>`
    );
  }

  function buildTableXlsx(sheetsInput, options) {
    const opts = options || {};
    const rawSheets = Array.isArray(sheetsInput) && sheetsInput.length > 0 && Array.isArray(sheetsInput[0])
      ? [{ name: opts.sheetName || 'CellCloak', grid: sheetsInput }]
      : Array.isArray(sheetsInput) && sheetsInput.length > 0
        ? sheetsInput
        : [{ name: 'CellCloak', grid: [] }];

    const usedNames = new Set();
    const sheets = rawSheets.map((s, idx) => ({
      name: sanitizeSheetName(s.name, idx + 1, usedNames),
      grid: Array.isArray(s.grid) ? s.grid : [],
    }));

    const contentOverrides = [
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`,
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`,
    ];
    const wbSheetsXml = [];
    const wbRelsXml = [];
    const zipEntries = [];

    sheets.forEach((sheet, i) => {
      const id = i + 1;
      const rId = `rId${id}`;
      contentOverrides.push(
        `<Override PartName="/xl/worksheets/sheet${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      );
      wbSheetsXml.push(`<sheet name="${escapeXml(sheet.name)}" sheetId="${id}" r:id="${rId}"/>`);
      wbRelsXml.push(
        `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${id}.xml"/>`
      );
      zipEntries.push({
        name: `xl/worksheets/sheet${id}.xml`,
        data: encoder.encode(buildWorksheetXml(sheet.grid, Object.assign({}, opts, { tabSelected: i === 0 }))),
      });
    });

    const stylesRelId = `rId${sheets.length + 1}`;
    wbRelsXml.push(
      `<Relationship Id="${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    );

    const contentTypesXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        contentOverrides.join('') +
      `</Types>`;

    const rootRelsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`;

    const workbookXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>${wbSheetsXml.join('')}</sheets>` +
      `</workbook>`;

    const workbookRelsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        wbRelsXml.join('') +
      `</Relationships>`;

    // Styles:
    // 0: default
    // 1: header (bold white on deep slate, thin border)
    // 2: explicit Text (@, numFmtId="49") -> prevents Excel leading-zero stripping!
    // 3: numeric general
    const stylesXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<fonts count="2">` +
          `<font><sz val="10"/><color rgb="FF0F172A"/><name val="Yu Gothic UI"/><charset val="128"/></font>` +
          `<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Yu Gothic UI"/><charset val="128"/></font>` +
        `</fonts>` +
        `<fills count="3">` +
          `<fill><patternFill patternType="none"/></fill>` +
          `<fill><patternFill patternType="gray125"/></fill>` +
          `<fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/></patternFill></fill>` +
        `</fills>` +
        `<borders count="2">` +
          `<border><left/><right/><top/><bottom/><diagonal/></border>` +
          `<border><left style="thin"><color rgb="FFE2E8F0"/></left><right style="thin"><color rgb="FFE2E8F0"/></right><top style="thin"><color rgb="FFE2E8F0"/></top><bottom style="thin"><color rgb="FFE2E8F0"/></bottom><diagonal/></border>` +
        `</borders>` +
        `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
        `<cellXfs count="4">` +
          `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
          `<xf numFmtId="49" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
          `<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
          `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
        `</cellXfs>` +
        `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
      `</styleSheet>`;

    zipEntries.unshift(
      { name: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
      { name: '_rels/.rels', data: encoder.encode(rootRelsXml) },
      { name: 'xl/workbook.xml', data: encoder.encode(workbookXml) },
      { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml) },
      { name: 'xl/styles.xml', data: encoder.encode(stylesXml) }
    );

    return buildZip(zipEntries);
  }

  const api = {
    crc32,
    buildZip,
    escapeXml,
    colIndexToLetters,
    shouldKeepAsText,
    buildTableXlsx,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.CellCloakXlsxWriter = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
