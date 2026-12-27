/**
 * CellCloak Zero-Dependency RFC 4180 CSV/TSV Parser & Serializer
 *
 * - Auto-detects comma, tab, or semicolon delimiters outside quoted fields.
 * - Preserves embedded newlines and escaped double-quotes.
 * - Optional CSV Formula Injection protection (neutralizes =, +, -, @ while keeping pure negative numbers).
 * - Exports clean CSV, TSV, and GFM Markdown tables (ideal for pasting into ChatGPT / Claude / Gemini).
 */
(function (root) {
  'use strict';

  function detectDelimiter(text) {
    if (!text || typeof text !== 'string') return ',';
    const candidates = [',', '\t', ';'];
    const sample = text.slice(0, 16384);
    const lines = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < sample.length && lines.length < 15; i++) {
      const ch = sample[i];
      if (ch === '"') {
        if (inQuotes && sample[i + 1] === '"') {
          current += '""';
          i++;
        } else {
          inQuotes = !inQuotes;
          current += ch;
        }
      } else if (!inQuotes && (ch === '\n' || ch === '\r')) {
        if (ch === '\r' && sample[i + 1] === '\n') i++;
        if (current.trim().length > 0) lines.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim().length > 0 && lines.length < 15) lines.push(current);
    if (lines.length === 0) return ',';

    let bestDelim = ',';
    let bestScore = -1;

    for (const delim of candidates) {
      const counts = lines.map((line) => {
        let count = 0;
        let q = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (ch === '"') {
            if (q && line[i + 1] === '"') i++;
            else q = !q;
          } else if (!q && ch === delim) {
            count++;
          }
        }
        return count;
      });

      const nonZero = counts.filter((c) => c > 0);
      if (nonZero.length === 0) continue;
      const first = counts[0];
      const consistent = counts.filter((c) => c === first && c > 0).length;
      const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
      const score = consistent * 10 + avg;
      if (score > bestScore) {
        bestScore = score;
        bestDelim = delim;
      }
    }

    return bestDelim;
  }

  function parseCsv(rawText, options) {
    const opts = options || {};
    let text = String(rawText == null ? '' : rawText);
    // Strip leading BOM if present
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }
    if (!text.length) {
      return { grid: [], delimiter: opts.delimiter || ',' };
    }

    const delimiter = opts.delimiter && opts.delimiter !== 'auto' ? opts.delimiter : detectDelimiter(text);
    const grid = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"' && field.length === 0) {
          inQuotes = true;
        } else if (ch === delimiter) {
          row.push(field);
          field = '';
        } else if (ch === '\r' || ch === '\n') {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          row.push(field);
          grid.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }

    // Push final row unless trailing newline left an empty phantom row
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      grid.push(row);
    }

    // Normalize ragged column counts to max width
    let maxCols = 0;
    for (let r = 0; r < grid.length; r++) {
      if (grid[r].length > maxCols) maxCols = grid[r].length;
    }
    for (let r = 0; r < grid.length; r++) {
      while (grid[r].length < maxCols) grid[r].push('');
    }

    return { grid, delimiter };
  }

  function needsFormulaGuard(val) {
    if (!val || typeof val !== 'string') return false;
    const firstCode = val.charCodeAt(0);
    if (firstCode <= 0x1f) return true;
    const trimmedStart = val.replace(/^[\x00-\x20\u00a0\u3000]+/, '');
    const lead = trimmedStart[0];
    if (!lead) return false;
    if (lead === '=' || lead === '+' || lead === '@' || lead === '|') {
      return true;
    }
    if (lead === '-') {
      // Allow pure negative numbers (e.g. -1200, -1,200.50) so accounting CSVs stay valid
      if (/^-\d{1,3}(?:,\d{3})*(?:\.\d+)?$/.test(trimmedStart) || /^-\d+(?:\.\d+)?$/.test(trimmedStart)) {
        return false;
      }
      return true;
    }
    return false;
  }

  function escapeCsvCell(value, delimiter, formulaGuard) {
    let str = String(value == null ? '' : value);
    if (formulaGuard && needsFormulaGuard(str)) {
      str = "'" + str;
    }
    const mustQuote =
      str.includes(delimiter) ||
      str.includes('"') ||
      str.includes('\n') ||
      str.includes('\r');
    if (mustQuote) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function stringifyCsv(grid, options) {
    const opts = options || {};
    const delimiter = opts.delimiter || ',';
    const lineEnding = opts.lineEnding || '\r\n';
    const formulaGuard = opts.formulaGuard !== false;
    if (!Array.isArray(grid) || grid.length === 0) return '';

    const lines = new Array(grid.length);
    for (let r = 0; r < grid.length; r++) {
      const row = Array.isArray(grid[r]) ? grid[r] : [];
      const cells = new Array(row.length);
      for (let c = 0; c < row.length; c++) {
        cells[c] = escapeCsvCell(row[c], delimiter, formulaGuard);
      }
      lines[r] = cells.join(delimiter);
    }
    return lines.join(lineEnding) + lineEnding;
  }

  function gridToTsv(grid, options) {
    const opts = options || {};
    return stringifyCsv(grid, {
      delimiter: '\t',
      lineEnding: '\n',
      formulaGuard: opts.formulaGuard !== false,
    });
  }

  function escapeMarkdownCell(val) {
    return String(val == null ? '' : val)
      .replace(/\r?\n/g, ' ')
      .replace(/\|/g, '\\|')
      .trim();
  }

  function gridToMarkdown(grid, maxRows) {
    if (!Array.isArray(grid) || grid.length === 0) return '';
    const limit = typeof maxRows === 'number' && maxRows > 0 ? Math.min(grid.length, maxRows) : grid.length;
    const colCount = grid[0].length || 1;
    const lines = [];

    const header = grid[0].map(escapeMarkdownCell);
    lines.push('| ' + header.join(' | ') + ' |');
    lines.push('| ' + new Array(colCount).fill('---').join(' | ') + ' |');

    for (let r = 1; r < limit; r++) {
      const row = grid[r];
      const cells = [];
      for (let c = 0; c < colCount; c++) {
        cells.push(escapeMarkdownCell(row[c]));
      }
      lines.push('| ' + cells.join(' | ') + ' |');
    }
    return lines.join('\n');
  }

  const api = {
    detectDelimiter,
    parseCsv,
    stringifyCsv,
    gridToTsv,
    gridToMarkdown,
    needsFormulaGuard,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.CellCloakCsv = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
