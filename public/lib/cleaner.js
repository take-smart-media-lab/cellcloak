/**
 * CellCloak Data Cleaner & Japanese Business Fuzzy Deduplication (名寄せ) Engine
 *
 * - Free: macOS NFD -> NFC repair, whitespace trim, line-break normalization,
 *   empty row removal, optional full-width alphanumeric normalization.
 * - Pro: Fuzzy deduplication (名寄せ) normalizing Japanese corporate designators
 *   (株式会社 / (株) / ㈱ / 合同会社 / 有限会社 / Co., Ltd. / Inc.), full-width/half-width,
 *   spaces, hyphens, and optional katakana/hiragana equivalence, with Keep-First,
 *   Merge-Non-Empty, or Mark-Duplicates modes.
 */
(function (root) {
  'use strict';

  function getEncodingLib() {
    if (typeof module !== 'undefined' && module.exports) {
      return require('./encoding.js');
    }
    return root.CellCloakEncoding;
  }

  function toHalfWidthAlnum(str) {
    return str
      .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/[－―‐−–—]/g, '-')
      // Only convert katakana prolonged sound mark ー to '-' when between digits (e.g. 090ー1234ー5678), never in words like データ
      .replace(/(\d)ー(?=\d)/g, '$1-')
      .replace(/　/g, ' ');
  }

  function katakanaToHiragana(str) {
    return str.replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
  }

  const CORP_DESIGNATORS_RE =
    /(?:株式会社|合同会社|有限会社|合資会社|合名会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人|特定非営利活動法人|医療法人社団|医療法人|学校法人|社会福祉法人|[(（]株[)）]|㈱|[(（]有[)）]|㈲|[(（]同[)）]|\bco\.?,?\s*ltd\.?\b|\binc\.?\b|\bcorp\.?(?:oration)?\b|\bllc\b|\bltd\.?\b)/gi;

  /**
   * Produces a canonical fuzzy-matching key for Japanese & global business fields.
   */
  function buildFuzzyKey(value, options) {
    const opts = options || {};
    let s = String(value == null ? '' : value).normalize('NFKC').trim().toLowerCase();
    if (!s) return '';
    if (opts.normalizeCorp !== false) {
      s = s.replace(CORP_DESIGNATORS_RE, '');
    }
    if (opts.normalizeKana !== false) {
      s = katakanaToHiragana(s);
    }
    // Remove whitespace, hyphens, dots, middle dots, commas, parentheses
    s = s.replace(/[\s\u3000\-‐‑‒–—―ー_.,・、。()（）「」『』]/g, '');
    return s;
  }

  function cleanCell(raw, opts, counters) {
    let val = String(raw == null ? '' : raw);

    if (opts.repairNfd !== false) {
      const enc = getEncodingLib();
      const res = enc.repairNfd(val);
      val = res.text;
      counters.nfdRepaired += res.repairedCount;
    }

    if (opts.normalizeNewlines !== false) {
      val = val.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    }

    if (opts.flattenCellNewlines) {
      val = val.replace(/\n+/g, ' ');
    }

    if (opts.trimWhitespace !== false) {
      val = val.replace(/^[\s\u3000\u00a0]+|[\s\u3000\u00a0]+$/g, '');
    }

    if (opts.normalizeFullWidthAlnum) {
      val = toHalfWidthAlnum(val);
    }

    return val;
  }

  function cleanGrid(inputGrid, options) {
    const opts = options || {};
    const hasHeader = opts.hasHeader !== false;
    const grid = Array.isArray(inputGrid) ? inputGrid : [];

    const counters = {
      originalRows: Math.max(0, grid.length - (hasHeader && grid.length > 0 ? 1 : 0)),
      outputRows: 0,
      nfdRepaired: 0,
      emptyRowsRemoved: 0,
      duplicatesFound: 0,
      duplicateGroups: 0,
      truncatedByFreeLimit: false,
      totalRowsBeforeLimit: 0,
    };

    if (grid.length === 0) {
      return { grid: [], stats: counters };
    }

    // Apply row cap for Free plan if specified (counts data rows excluding header)
    const maxDataRows = typeof opts.maxDataRows === 'number' && opts.maxDataRows > 0 ? opts.maxDataRows : Infinity;
    let workingGrid = grid;
    const totalDataRows = Math.max(0, grid.length - (hasHeader ? 1 : 0));
    counters.totalRowsBeforeLimit = totalDataRows;

    if (totalDataRows > maxDataRows) {
      workingGrid = grid.slice(0, maxDataRows + (hasHeader ? 1 : 0));
      counters.truncatedByFreeLimit = true;
    }

    // Step 1: Cell-level cleaning & empty row filtering (track per-row cell modification indices + pre-clean values)
    const cleaned = [];
    const cleanedChangedCols = [];
    for (let r = 0; r < workingGrid.length; r++) {
      const row = Array.isArray(workingGrid[r]) ? workingGrid[r] : [];
      const rowChanges = new Map();
      const cleanedRow = row.map((cell, cIdx) => {
        const origStr = String(cell == null ? '' : cell);
        const nextStr = cleanCell(origStr, opts, counters);
        if (nextStr !== origStr) rowChanges.set(cIdx, origStr);
        return nextStr;
      });
      const isHeaderRow = hasHeader && r === 0;
      const isEmpty = cleanedRow.every((c) => c === '');
      if (!isHeaderRow && opts.removeEmptyRows !== false && isEmpty) {
        counters.emptyRowsRemoved++;
        continue;
      }
      cleaned.push(cleanedRow);
      cleanedChangedCols.push(rowChanges);
    }

    // Step 2: Optional Pro Fuzzy Deduplication (名寄せ)
    let finalGrid = cleaned;
    let finalChangedCols = cleanedChangedCols;
    if (opts.dedupEnabled && cleaned.length > (hasHeader ? 1 : 0)) {
      const dedupMode = opts.dedupMode || 'merge'; // 'merge' | 'remove' | 'mark'
      const header = hasHeader ? cleaned[0] : null;
      const headerChanges = hasHeader ? cleanedChangedCols[0] : null;
      const dataRows = hasHeader ? cleaned.slice(1) : cleaned;
      const dataRowChanges = hasHeader ? cleanedChangedCols.slice(1) : cleanedChangedCols;
      const colCount = (header ? header.length : (dataRows[0] ? dataRows[0].length : 0));

      let keyCols = Array.isArray(opts.dedupColumns) && opts.dedupColumns.length > 0
        ? opts.dedupColumns.filter((idx) => idx >= 0 && idx < colCount)
        : [];
      if (keyCols.length === 0) {
        keyCols = Array.from({ length: colCount }, (_, i) => i);
      }

      const keyToGroup = new Map();
      const groupEntries = [];

      for (let i = 0; i < dataRows.length; i++) {
        const row = dataRows[i];
        const changes = dataRowChanges[i];
        const compositeKey = keyCols
          .map((c) => buildFuzzyKey(row[c], opts))
          .join('\u001f');

        const allKeyBlank = compositeKey.replace(/\u001f/g, '') === '';
        if (allKeyBlank) {
          groupEntries.push({ key: null, rows: [row], changeSets: [changes], groupId: null });
          continue;
        }

        if (keyToGroup.has(compositeKey)) {
          const group = keyToGroup.get(compositeKey);
          group.rows.push(row);
          group.changeSets.push(changes);
          counters.duplicatesFound++;
        } else {
          const group = { key: compositeKey, rows: [row], changeSets: [changes], groupId: null };
          keyToGroup.set(compositeKey, group);
          groupEntries.push(group);
        }
      }

      let dupGroupSeq = 0;
      for (const g of groupEntries) {
        if (g.rows.length > 1) {
          dupGroupSeq++;
          g.groupId = `DUP_${String(dupGroupSeq).padStart(3, '0')}`;
        }
      }
      counters.duplicateGroups = dupGroupSeq;

      if (dedupMode === 'mark') {
        const isJa = (opts.locale || 'ja') === 'ja';
        const out = [];
        const outChanges = [];
        if (header) {
          out.push([...header, isJa ? '名寄せグループ' : 'Dedup_Group']);
          outChanges.push(new Map(headerChanges));
        }
        const rowToGroupId = new Map();
        for (const g of groupEntries) {
          for (const r of g.rows) rowToGroupId.set(r, g.groupId || '');
        }
        for (let i = 0; i < dataRows.length; i++) {
          const r = dataRows[i];
          const gid = rowToGroupId.get(r) || '';
          const nextRow = [...r, gid];
          const nextChanges = new Map(dataRowChanges[i]);
          if (gid) nextChanges.set(nextRow.length - 1, '');
          out.push(nextRow);
          outChanges.push(nextChanges);
        }
        finalGrid = out;
        finalChangedCols = outChanges;
      } else if (dedupMode === 'remove') {
        const out = [];
        const outChanges = [];
        if (header) {
          out.push(header);
          outChanges.push(headerChanges);
        }
        for (const g of groupEntries) {
          out.push(g.rows[0]);
          outChanges.push(g.changeSets[0]);
        }
        finalGrid = out;
        finalChangedCols = outChanges;
      } else {
        // 'merge': keep first row, backfill blank cells from duplicate rows
        const out = [];
        const outChanges = [];
        if (header) {
          out.push(header);
          outChanges.push(headerChanges);
        }
        for (const g of groupEntries) {
          const merged = [...g.rows[0]];
          const mergedChanges = new Map(g.changeSets[0]);
          for (let j = 1; j < g.rows.length; j++) {
            const dup = g.rows[j];
            for (let c = 0; c < merged.length; c++) {
              if (!merged[c] && dup[c]) {
                merged[c] = dup[c];
                if (!mergedChanges.has(c)) mergedChanges.set(c, '');
              }
            }
          }
          out.push(merged);
          outChanges.push(mergedChanges);
        }
        finalGrid = out;
        finalChangedCols = outChanges;
      }
    }

    const changedCells = new Set();
    const cellBeforeMap = new Map();
    for (let r = 0; r < finalChangedCols.length; r++) {
      for (const [c, beforeVal] of finalChangedCols[r].entries()) {
        const key = `${r}:${c}`;
        changedCells.add(key);
        cellBeforeMap.set(key, beforeVal);
      }
    }

    counters.outputRows = Math.max(0, finalGrid.length - (hasHeader && finalGrid.length > 0 ? 1 : 0));
    return { grid: finalGrid, stats: counters, changedCells, cellBeforeMap };
  }

  const api = {
    toHalfWidthAlnum,
    katakanaToHiragana,
    buildFuzzyKey,
    cleanGrid,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.CellCloakCleaner = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
