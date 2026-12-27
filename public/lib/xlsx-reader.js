/**
 * CellCloak Zero-Dependency Native Excel (.xlsx) Reader
 *
 * Parses OOXML .xlsx archives 100% locally in Browser & Node.js (v18+) using standard
 * Web Streams DecompressionStream('deflate-raw'). Zero external libraries, zero CVEs.
 *
 * Security & Japanese Excel hardening:
 * - Enforces ZIP entry count, per-entry, and cumulative decompressed byte ceilings (ZIP bomb guard).
 * - Caps sparse row/col coordinates and total allocated cells to block sparse-sheet OOM DoS.
 * - Attribute-aware XML tag parsing (handles `/` in URIs & `yyyy/mm/dd` date formats, single/double quotes).
 * - Strips Japanese Excel phonetic furigana runs (<rPh>...</rPh>) so names never duplicate.
 * - Handles self-closing <row .../> tags cleanly.
 */
(function (root) {
  'use strict';

  const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
  const MAX_ZIP_ENTRIES = 500;
  const MAX_ENTRY_BYTES = 50 * 1024 * 1024; // 50 MB per XML part
  const MAX_TOTAL_DECOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB cumulative archive cap
  const MAX_ROWS = 200000;
  const MAX_COLS = 1000;
  const MAX_GRID_CELLS = 5000000;

  function decodeXmlEntities(str) {
    if (!str || !str.includes('&')) return str || '';
    return str.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g, (m, hex, dec, named) => {
      if (hex) {
        const cp = parseInt(hex, 16);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
      }
      if (dec) {
        const cp = parseInt(dec, 10);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
      }
      switch (named) {
        case 'amp': return '&';
        case 'lt': return '<';
        case 'gt': return '>';
        case 'quot': return '"';
        case 'apos': return "'";
        default: return m;
      }
    });
  }

  function decodeExcelEscapes(str) {
    return str.replace(/_x([0-9A-Fa-f]{4})_/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return String.fromCharCode(code);
    });
  }

  function parseAttributes(attrStr) {
    const attrs = {};
    if (!attrStr) return attrs;
    const re = /([A-Za-z0-9_:\-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(attrStr)) !== null) {
      const rawVal = m[2] !== undefined ? m[2] : m[3];
      attrs[m[1]] = decodeXmlEntities(rawVal);
    }
    return attrs;
  }

  async function inflateRaw(compressedBytes, maxBytes) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('DEFLATE_UNSUPPORTED');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    // Attach .catch() immediately so canceling reader on overflow never causes unhandled rejection
    const writePromise = writer.write(compressedBytes).then(() => writer.close()).catch(() => {});

    const reader = ds.readable.getReader();
    const chunks = [];
    let total = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch (_e) {}
        await writePromise;
        throw new Error('ZIP_ENTRY_TOO_LARGE');
      }
      chunks.push(value);
    }

    await writePromise;

    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }

  async function readZipEntries(inputBytes) {
    const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
    if (bytes.length < 22) throw new Error('INVALID_ZIP');

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    let eocdOffset = -1;
    const minSearch = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minSearch; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) throw new Error('INVALID_ZIP_EOCD');

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);

    if (totalEntries > MAX_ZIP_ENTRIES) {
      throw new Error('ZIP_TOO_MANY_ENTRIES');
    }
    if (cdOffset + cdSize > bytes.length) {
      throw new Error('INVALID_ZIP_CD');
    }

    const entries = new Map();
    let ptr = cdOffset;

    for (let i = 0; i < totalEntries; i++) {
      if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) {
        throw new Error('INVALID_ZIP_CD_ENTRY');
      }
      const method = view.getUint16(ptr + 10, true);
      const compSize = view.getUint32(ptr + 20, true);
      const uncompSize = view.getUint32(ptr + 24, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localOffset = view.getUint32(ptr + 42, true);

      const name = utf8Decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen)).replace(/\\/g, '/');
      ptr += 46 + nameLen + extraLen + commentLen;

      if (name.endsWith('/')) continue;
      if (uncompSize > MAX_ENTRY_BYTES || compSize > MAX_ENTRY_BYTES) {
        throw new Error('ZIP_ENTRY_TOO_LARGE');
      }

      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
        throw new Error('INVALID_ZIP_LOCAL_HEADER');
      }
      const lNameLen = view.getUint16(localOffset + 26, true);
      const lExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lNameLen + lExtraLen;
      const dataEnd = dataStart + compSize;
      if (dataEnd > bytes.length) throw new Error('INVALID_ZIP_BOUNDS');

      entries.set(name.toLowerCase(), {
        name,
        method,
        compressed: bytes.subarray(dataStart, dataEnd),
        uncompSize,
      });
    }

    return entries;
  }

  async function extractEntryText(entries, path, budget) {
    const normalized = path.replace(/^\/+/, '').toLowerCase();
    const entry = entries.get(normalized);
    if (!entry) return null;
    const remaining = budget ? Math.min(MAX_ENTRY_BYTES, budget.remaining) : MAX_ENTRY_BYTES;
    let rawBytes;
    if (entry.method === 0) {
      if (entry.compressed.byteLength > remaining) {
        throw new Error('ZIP_ENTRY_TOO_LARGE');
      }
      rawBytes = entry.compressed;
    } else if (entry.method === 8) {
      rawBytes = await inflateRaw(entry.compressed, remaining);
    } else {
      throw new Error(`UNSUPPORTED_ZIP_METHOD_${entry.method}`);
    }
    if (budget) {
      budget.remaining -= rawBytes.byteLength;
      if (budget.remaining < 0) throw new Error('ZIP_ENTRY_TOO_LARGE');
    }
    return utf8Decoder.decode(rawBytes);
  }

  function colLettersToIndex(letters) {
    let idx = 0;
    const upper = letters.toUpperCase();
    for (let i = 0; i < upper.length; i++) {
      idx = idx * 26 + (upper.charCodeAt(i) - 64);
    }
    return idx - 1;
  }

  function parseSharedStrings(xml) {
    if (!xml) return [];
    const list = [];
    const siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
    let siMatch;
    while ((siMatch = siRe.exec(xml)) !== null) {
      // Strip Japanese Excel phonetic furigana runs (<rPh>...</rPh>) so names aren't duplicated
      const inner = siMatch[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
      let text = '';
      const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
      let tMatch;
      while ((tMatch = tRe.exec(inner)) !== null) {
        text += decodeExcelEscapes(decodeXmlEntities(tMatch[1]));
      }
      list.push(text);
    }
    return list;
  }

  function parseDateStyleIndices(stylesXml) {
    const dateStyles = new Set();
    if (!stylesXml) return dateStyles;

    const customDateFmtIds = new Set();
    // Attribute-aware regex so formatCode="yyyy/mm/dd" matches properly
    const numFmtRe = /<numFmt\s+((?:[^>"']|"[^"]*"|'[^']*')*?)\/?>/g;
    let nfMatch;
    while ((nfMatch = numFmtRe.exec(stylesXml)) !== null) {
      const attrs = parseAttributes(nfMatch[1]);
      const id = parseInt(attrs.numFmtId, 10);
      const code = (attrs.formatCode || '').replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').toLowerCase();
      if (Number.isFinite(id) && /[ymd]/.test(code) && !/[$¥€£#0]/.test(code.replace(/[ymdhms:\-\/.\s年月日]/g, ''))) {
        customDateFmtIds.add(id);
      }
    }

    const builtInDateIds = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

    const cellXfsMatch = /<cellXfs(?:\s[^>]*)?>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
    if (!cellXfsMatch) return dateStyles;

    const xfRe = /<xf\s+((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>[\s\S]*?<\/xf>)/g;
    let xfMatch;
    let idx = 0;
    while ((xfMatch = xfRe.exec(cellXfsMatch[1])) !== null) {
      const attrs = parseAttributes(xfMatch[1]);
      const numFmtId = parseInt(attrs.numFmtId, 10);
      if (builtInDateIds.has(numFmtId) || customDateFmtIds.has(numFmtId)) {
        dateStyles.add(idx);
      }
      idx++;
    }
    return dateStyles;
  }

  function excelSerialToIsoDate(serial, isDate1904) {
    const num = Number(serial);
    const minSerial = isDate1904 ? 0 : 1;
    if (!Number.isFinite(num) || num < minSerial || num > 2958465) return String(serial);
    // 1900 date system epoch offset = 25569 days; macOS Excel 1904 date system offset = 24107 days
    const epochOffset = isDate1904 ? 24107 : 25569;
    const utcMs = Math.round((num - epochOffset) * 86400 * 1000);
    const d = new Date(utcMs);
    if (Number.isNaN(d.getTime())) return String(serial);
    const pad = (n) => String(n).padStart(2, '0');
    const datePart = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    const frac = num - Math.floor(num);
    if (frac > 0.00001) {
      return `${datePart} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
    }
    return datePart;
  }

  function parseWorksheetXml(xml, sharedStrings, dateStyles, isDate1904) {
    if (!xml) return [];
    const sheetDataMatch = /<sheetData(?:\s[^>]*)?>([\s\S]*?)<\/sheetData>/.exec(xml);
    if (!sheetDataMatch) return [];

    const rowsMap = new Map();
    let maxRowIdx = -1;
    let maxColIdx = -1;

    // Handles both self-closing <row r="5"/> and <row r="5">...</row>
    const rowRe = /<row(?:\s((?:[^>"']|"[^"]*"|'[^']*')*?))?(?:\/>|>([\s\S]*?)<\/row>)/g;
    let rowMatch;
    let sequentialRowIdx = 0;

    while ((rowMatch = rowRe.exec(sheetDataMatch[1])) !== null) {
      const rowAttrs = parseAttributes(rowMatch[1] || '');
      const rowIdx = rowAttrs.r ? parseInt(rowAttrs.r, 10) - 1 : sequentialRowIdx;
      sequentialRowIdx = rowIdx + 1;
      const rowContent = rowMatch[2];
      if (!rowContent) continue; // Self-closing empty <row/>
      if (rowIdx < 0) continue;
      if (rowIdx >= MAX_ROWS) {
        if (/<(?:v|t)\b[^>]*>[^<]+<\/(?:v|t)>/.test(rowContent)) {
          throw new Error('XLSX_ROW_LIMIT_EXCEEDED');
        }
        continue;
      }

      const cellRe = /<c(?:\s((?:[^>"']|"[^"]*"|'[^']*')*?))?(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cellMatch;
      let sequentialColIdx = 0;

      while ((cellMatch = cellRe.exec(rowContent)) !== null) {
        const attrs = parseAttributes(cellMatch[1] || '');
        const body = cellMatch[2] || '';

        let colIdx = sequentialColIdx;
        if (attrs.r) {
          const refMatch = /^([A-Za-z]+)\d+$/.exec(attrs.r);
          if (refMatch) colIdx = colLettersToIndex(refMatch[1]);
        }
        sequentialColIdx = colIdx + 1;
        if (colIdx < 0) continue;

        const cellType = attrs.t || 'n';
        let value = '';

        if (cellType === 'inlineStr') {
          const cleanBody = body.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
          const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
          let tm;
          while ((tm = tRe.exec(cleanBody)) !== null) {
            value += decodeExcelEscapes(decodeXmlEntities(tm[1]));
          }
        } else {
          const vMatch = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body);
          const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : '';
          if (cellType === 's') {
            const ssIdx = parseInt(rawV, 10);
            value = Number.isFinite(ssIdx) && sharedStrings[ssIdx] !== undefined ? sharedStrings[ssIdx] : '';
          } else if (cellType === 'b') {
            value = rawV === '1' ? 'TRUE' : 'FALSE';
          } else if (cellType === 'str' || cellType === 'e') {
            value = decodeExcelEscapes(rawV);
          } else {
            const styleIdx = attrs.s !== undefined ? parseInt(attrs.s, 10) : -1;
            if (rawV !== '' && dateStyles.has(styleIdx)) {
              value = excelSerialToIsoDate(rawV, isDate1904);
            } else {
              value = rawV;
            }
          }
        }

        // Ignore completely empty formatted cells when expanding bounds (prevents stray Excel formatting OOM)
        if (value === '') continue;
        if (colIdx >= MAX_COLS) {
          throw new Error('XLSX_COL_LIMIT_EXCEEDED');
        }

        let rowObj = rowsMap.get(rowIdx);
        if (!rowObj) {
          rowObj = new Map();
          rowsMap.set(rowIdx, rowObj);
        }
        rowObj.set(colIdx, value);
        if (rowIdx > maxRowIdx) maxRowIdx = rowIdx;
        if (colIdx > maxColIdx) maxColIdx = colIdx;
      }
    }

    if (maxRowIdx < 0 || maxColIdx < 0) return [];
    if ((maxRowIdx + 1) * (maxColIdx + 1) > MAX_GRID_CELLS) {
      throw new Error('XLSX_SHEET_TOO_LARGE');
    }

    const grid = [];
    for (let r = 0; r <= maxRowIdx; r++) {
      const src = rowsMap.get(r);
      const outRow = new Array(maxColIdx + 1).fill('');
      if (src) {
        for (const [c, val] of src.entries()) {
          outRow[c] = val;
        }
      }
      grid.push(outRow);
    }
    return grid;
  }

  function resolveRelativeTarget(target) {
    if (!target) return '';
    const rawPath = target.startsWith('/') ? target.slice(1) : (target.startsWith('xl/') ? target : `xl/${target}`);
    const parts = rawPath.split('/');
    const stack = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') stack.pop();
      else stack.push(part);
    }
    return stack.join('/');
  }

  async function parseXlsx(inputBytes) {
    const entries = await readZipEntries(inputBytes);
    const budget = { remaining: MAX_TOTAL_DECOMPRESSED_BYTES };

    const workbookXml = await extractEntryText(entries, 'xl/workbook.xml', budget);
    if (!workbookXml) throw new Error('INVALID_XLSX_NO_WORKBOOK');

    const relsXml = await extractEntryText(entries, 'xl/_rels/workbook.xml.rels', budget);
    const relMap = new Map();
    if (relsXml) {
      // Attribute-aware regex so `/` in Type="http://..." and Target="worksheets/sheet1.xml" matches!
      const relRe = /<Relationship\s+((?:[^>"']|"[^"]*"|'[^']*')*?)\/?>/g;
      let rm;
      while ((rm = relRe.exec(relsXml)) !== null) {
        const attrs = parseAttributes(rm[1]);
        if (attrs.Id && attrs.Target) {
          relMap.set(attrs.Id, resolveRelativeTarget(attrs.Target));
        }
      }
    }

    const sharedStringsXml = await extractEntryText(entries, 'xl/sharedStrings.xml', budget);
    const sharedStrings = parseSharedStrings(sharedStringsXml);

    const stylesXml = await extractEntryText(entries, 'xl/styles.xml', budget);
    const dateStyles = parseDateStyleIndices(stylesXml);

    const isDate1904 = /<workbookPr\b[^>]*\bdate1904\s*=\s*(?:"(?:1|true)"|'(?:1|true)')/i.test(workbookXml);

    const sheets = [];
    const sheetRe = /<sheet\s+((?:[^>"']|"[^"]*"|'[^']*')*?)\/?>/g;
    let sm;
    let idx = 1;
    while ((sm = sheetRe.exec(workbookXml)) !== null) {
      const attrs = parseAttributes(sm[1]);
      const name = attrs.name || `Sheet${idx}`;
      const rId = attrs['r:id'] || attrs.id;
      const target = (rId && relMap.get(rId)) || `xl/worksheets/sheet${idx}.xml`;
      const sheetXml = await extractEntryText(entries, target, budget);
      const grid = parseWorksheetXml(sheetXml, sharedStrings, dateStyles, isDate1904);
      sheets.push({ name, grid });
      idx++;
    }

    if (sheets.length === 0) {
      throw new Error('INVALID_XLSX_NO_SHEETS');
    }

    return { sheets };
  }

  const api = {
    parseXlsx,
    readZipEntries,
    excelSerialToIsoDate,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.CellCloakXlsxReader = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
