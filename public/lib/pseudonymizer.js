/**
 * CellCloak Consistent Reversible Dummy Replacement & Restore Engine
 *
 * - Free mode ('mask'): Fixed placeholder redaction ([非公開] / [REDACTED] or category labels).
 * - Pro mode ('dummy'): Consistent pseudonymization across cells, rows, and multiple files
 *   so generative AI (ChatGPT, Claude, Gemini) can analyze entity relationships safely,
 *   paired with a 100% local Mapping Vault JSON for deterministic 1-click restoration.
 */
(function (root) {
  'use strict';

  function getDetectorLib() {
    if (typeof module !== 'undefined' && module.exports) {
      return require('./detector.js');
    }
    return root.CellCloakDetector;
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function pad3(n) {
    return String(n).padStart(3, '0');
  }

  function pad4(n) {
    return String(n).padStart(4, '0');
  }

  function generateDummyToken(category, seq, originalText, locale) {
    const isJa = (locale || 'ja') === 'ja';
    switch (category) {
      case 'email':
        return `user_${pad3(seq)}@example.invalid`;
      case 'phone':
        return isJa ? `090-0000-${pad4(seq)}` : `555-0100-${pad4(seq)}`;
      case 'invoice':
        if (/^T\d{13}$/i.test(originalText.trim())) {
          return `T${String(seq).padStart(13, '0')}`;
        }
        return isJa ? `[登録番号_${pad3(seq)}]` : `[TAX_ID_${pad3(seq)}]`;
      case 'card':
        return `4000-0000-0000-${pad4(seq)}`;
      case 'secrets':
        return `[SECRET_${pad3(seq)}]`;
      case 'postal': {
        const nfkcPostal = originalText.normalize('NFKC').replace(/[－―‐−–—]/g, '-').trim();
        if (/^〒\s?\d{3}-?\d{4}$/.test(nfkcPostal)) {
          return `〒000-${pad4(seq)}`;
        }
        if (/^\d{3}-\d{4}$/.test(nfkcPostal)) {
          return `000-${pad4(seq)}`;
        }
        return isJa ? `[住所_${pad3(seq)}]` : `[ADDRESS_${pad3(seq)}]`;
      }
      case 'money':
        return isJa ? `[金額_${pad3(seq)}]` : `[AMOUNT_${pad3(seq)}]`;
      case 'jpPerson':
        return isJa ? `人物_${pad3(seq)}` : `Person_${pad3(seq)}`;
      case 'jpOrgName':
        return isJa ? `会社_${pad3(seq)}` : `Company_${pad3(seq)}`;
      case 'custom':
      default:
        return isJa ? `[機密_${pad3(seq)}]` : `[MASK_${pad3(seq)}]`;
    }
  }

  function generateMaskLabel(category, locale) {
    const isJa = (locale || 'ja') === 'ja';
    const labels = isJa
      ? {
          email: '[メール非公開]',
          phone: '[電話非公開]',
          card: '[カード非公開]',
          secrets: '[キー非公開]',
          invoice: '[番号非公開]',
          postal: '[住所非公開]',
          money: '[金額非公開]',
          jpOrgName: '[社名・氏名非公開]',
          jpPerson: '[氏名非公開]',
          custom: '[非公開]',
        }
      : {
          email: '[EMAIL]',
          phone: '[PHONE]',
          card: '[CARD]',
          secrets: '[SECRET]',
          invoice: '[TAX_ID]',
          postal: '[ADDRESS]',
          money: '[AMOUNT]',
          jpOrgName: '[ENTITY]',
          jpPerson: '[PERSON]',
          custom: '[REDACTED]',
        };
    return labels[category] || (isJa ? '[非公開]' : '[REDACTED]');
  }

  function createSession(options) {
    const opts = options || {};
    const locale = opts.locale || 'ja';
    const mode = opts.mode || 'mask'; // 'mask' | 'dummy'
    const detector = getDetectorLib();

    // Map key: `${category}\u001f${normalizedOriginal}` -> { token, original, category, count }
    const forwardMap = new Map();
    const usedTokens = new Set();
    const categorySeq = Object.create(null);
    const categoryCounts = Object.create(null);
    const existingTextCorpus = [];
    let totalHits = 0;

    function registerExistingStrings(grid) {
      if (!Array.isArray(grid)) return;
      for (let r = 0; r < grid.length; r++) {
        const row = grid[r];
        if (!Array.isArray(row)) continue;
        for (let c = 0; c < row.length; c++) {
          const val = row[c];
          if (typeof val === 'string' && val.length >= 4) {
            existingTextCorpus.push(val);
          }
        }
      }
    }

    function collidesWithOriginal(candidateToken, cellText) {
      if (usedTokens.has(candidateToken)) return true;
      if (cellText && cellText.includes(candidateToken)) return true;
      for (let i = 0; i < existingTextCorpus.length; i++) {
        if (existingTextCorpus[i].includes(candidateToken)) return true;
      }
      return false;
    }

    function getOrCreateToken(original, category, cellText) {
      let baseOriginal = original;
      let suffix = '';
      let effectiveCategory = category;

      // Separate honorific '様' outside the dummy token so AI variations like "人物_001さん" still restore cleanly
      if (category === 'jpOrgName' && original.trim().endsWith('様')) {
        const idx = original.lastIndexOf('様');
        baseOriginal = original.slice(0, idx);
        suffix = original.slice(idx);
        effectiveCategory = 'jpPerson';
      } else if (category === 'jpPerson' && original.trim().endsWith('様')) {
        const idx = original.lastIndexOf('様');
        baseOriginal = original.slice(0, idx);
        suffix = original.slice(idx);
      }

      const canonical = `${effectiveCategory}\u001f${baseOriginal.normalize('NFKC').trim()}`;
      categoryCounts[category] = (categoryCounts[category] || 0) + 1;
      totalHits++;

      if (mode !== 'dummy') {
        return generateMaskLabel(category, locale);
      }

      let existing = forwardMap.get(canonical);
      if (existing) {
        existing.count++;
        return existing.token + suffix;
      }

      let token;
      do {
        categorySeq[effectiveCategory] = (categorySeq[effectiveCategory] || 0) + 1;
        token = generateDummyToken(effectiveCategory, categorySeq[effectiveCategory], baseOriginal, locale);
      } while (collidesWithOriginal(token, cellText));

      usedTokens.add(token);
      existing = {
        token,
        original: baseOriginal,
        category: effectiveCategory,
        count: 1,
      };
      forwardMap.set(canonical, existing);
      return token + suffix;
    }

    function transformCell(text, cellOptions) {
      const str = String(text == null ? '' : text);
      if (!str.trim()) return { text: str, hits: [] };

      const cOpts = cellOptions || {};
      const categories = cOpts.categories || opts.categories || {};
      const customTerms = cOpts.customTerms || opts.customTerms || [];
      const customTermsRegex = cOpts.customTermsRegex || null;
      const headerHint = cOpts.headerHint || null;

      // 1. Run pattern-based detector first
      const matches = detector.findMatches(str, { categories, customTerms, customTermsRegex });
      if (matches.length > 0) {
        let out = '';
        let cursor = 0;
        const hits = [];
        for (const m of matches) {
          const replacement = getOrCreateToken(m.text, m.category, str);
          out += str.slice(cursor, m.start) + replacement;
          cursor = m.end;
          hits.push({ category: m.category, original: m.text, replacement });
        }
        out += str.slice(cursor);
        return { text: out, hits };
      }

      // 2. Optional Header-Hint fallback for bare values in PII columns (Pro)
      if (cOpts.useHeaderHints && headerHint && str.trim().length >= 2) {
        const hintCategoryEnabled =
          headerHint === 'jpPerson' ? Boolean(categories.jpOrgName) : Boolean(categories[headerHint]);

        if (hintCategoryEnabled) {
          const trimmedOrig = str.trim();
          const nfkcTrimmed = trimmedOrig.normalize('NFKC').replace(/[－―‐−–—]/g, '-').trim();

          // For money columns with plain half-width OR full-width digits like "1,250,000" or "１，２５０，０００"
          if (headerHint === 'money' && !/^-?\d{1,3}(?:,\d{3})*(?:\.\d+)?$|^-?\d+(?:\.\d+)?$/.test(nfkcTrimmed)) {
            return { text: str, hits: [] };
          }
          // For invoice columns with bare 12-13 digit numbers (full-width & lowercase 't' supported)
          if (headerHint === 'invoice' && !/^T?\d{12,13}$/i.test(nfkcTrimmed.replace(/[-\s]/g, ''))) {
            return { text: str, hits: [] };
          }
          const replacement = getOrCreateToken(trimmedOrig, headerHint, str);
          return {
            text: str.replace(trimmedOrig, replacement),
            hits: [{ category: headerHint, original: trimmedOrig, replacement }],
          };
        }
      }

      return { text: str, hits: [] };
    }

    function transformGrid(inputGrid, gridOptions) {
      const gOpts = gridOptions || {};
      const hasHeader = gOpts.hasHeader !== false;
      const maskHeader = gOpts.maskHeader === true;
      const useHeaderHints = gOpts.useHeaderHints === true;
      const categories = gOpts.categories || opts.categories || {};
      const customTerms = gOpts.customTerms || opts.customTerms || [];

      const grid = Array.isArray(inputGrid) ? inputGrid : [];
      if (grid.length === 0) {
        return { grid: [], cellHits: [], totalHits: 0 };
      }

      if (mode === 'dummy') {
        registerExistingStrings(grid);
      }

      const customTermsRegex =
        categories.custom && typeof detector.compileCustomTermsRegex === 'function'
          ? detector.compileCustomTermsRegex(customTerms)
          : null;

      const headerHints =
        hasHeader && useHeaderHints
          ? grid[0].map((h) => detector.detectHeaderCategory(h))
          : [];

      const outGrid = new Array(grid.length);
      const cellHits = [];
      let gridHits = 0;

      for (let r = 0; r < grid.length; r++) {
        const row = grid[r];
        if (hasHeader && r === 0 && !maskHeader) {
          outGrid[r] = [...row];
          continue;
        }
        const outRow = new Array(row.length);
        for (let c = 0; c < row.length; c++) {
          const res = transformCell(row[c], {
            categories,
            customTerms,
            customTermsRegex,
            useHeaderHints,
            headerHint: headerHints[c] || null,
          });
          outRow[c] = res.text;
          if (res.hits.length > 0) {
            gridHits += res.hits.length;
            cellHits.push({ row: r, col: c, hits: res.hits });
          }
        }
        outGrid[r] = outRow;
      }

      return { grid: outGrid, cellHits, totalHits: gridHits };
    }

    function exportVault() {
      const entries = Array.from(forwardMap.values()).map((item) => ({
        token: item.token,
        original: item.original,
        category: item.category,
        count: item.count,
      }));
      return {
        version: 1,
        product: 'CellCloak',
        createdAt: new Date().toISOString(),
        locale,
        entryCount: entries.length,
        entries,
      };
    }

    function getSummary() {
      return {
        mode,
        totalHits,
        uniqueEntities: forwardMap.size,
        categoryCounts: Object.assign({}, categoryCounts),
      };
    }

    return {
      transformCell,
      transformGrid,
      exportVault,
      getSummary,
    };
  }

  function validateVault(vault) {
    if (!vault || typeof vault !== 'object' || !Array.isArray(vault.entries)) {
      return { ok: false, error: 'INVALID_VAULT_FORMAT' };
    }
    const cleanEntries = [];
    const seenTokens = new Set();
    for (const item of vault.entries) {
      if (!item || typeof item !== 'object') continue;
      const token = typeof item.token === 'string' ? item.token : '';
      const original = typeof item.original === 'string' ? item.original : '';
      if (!token || !original || seenTokens.has(token)) continue;
      seenTokens.add(token);
      cleanEntries.push({
        token,
        original,
        category: typeof item.category === 'string' ? item.category : 'custom',
      });
    }
    if (cleanEntries.length === 0) {
      return { ok: false, error: 'EMPTY_VAULT' };
    }
    return { ok: true, entries: cleanEntries };
  }

  function compileVault(vault) {
    const check = validateVault(vault);
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    const tokenMap = new Map();
    const sortedTokens = check.entries
      .map((e) => {
        tokenMap.set(e.token, e.original);
        return e.token;
      })
      .sort((a, b) => b.length - a.length);
    const pattern = new RegExp(sortedTokens.map(escapeRegex).join('|'), 'g');
    return { ok: true, tokenMap, pattern };
  }

  function applyCompiledVault(inputText, compiled) {
    const str = String(inputText == null ? '' : inputText);
    if (!str) return { text: str, restoredCount: 0, matchedTokens: [] };

    let restoredCount = 0;
    const matchedSet = new Set();
    compiled.pattern.lastIndex = 0;
    const restored = str.replace(compiled.pattern, (matched) => {
      const orig = compiled.tokenMap.get(matched);
      if (orig !== undefined) {
        restoredCount++;
        matchedSet.add(matched);
        return orig;
      }
      return matched;
    });
    return { text: restored, restoredCount, matchedTokens: Array.from(matchedSet) };
  }

  /**
   * Restores dummy tokens back to original PII in a single deterministic pass
   * (longest-token-first regex so restored strings never trigger chained re-replacement).
   */
  function restoreText(inputText, vault) {
    const str = String(inputText == null ? '' : inputText);
    const compiled = compileVault(vault);
    if (!compiled.ok) {
      return { ok: false, error: compiled.error, text: str, restoredCount: 0, matchedTokens: [] };
    }
    const res = applyCompiledVault(str, compiled);
    return {
      ok: true,
      text: res.text,
      restoredCount: res.restoredCount,
      matchedTokens: res.matchedTokens,
    };
  }

  function restoreGrid(inputGrid, vault) {
    const grid = Array.isArray(inputGrid) ? inputGrid : [];
    const compiled = compileVault(vault);
    if (!compiled.ok) {
      return { ok: false, error: compiled.error, grid, restoredCount: 0 };
    }

    let totalRestored = 0;
    const outGrid = grid.map((row) =>
      row.map((cell) => {
        const res = applyCompiledVault(cell, compiled);
        totalRestored += res.restoredCount;
        return res.text;
      })
    );

    return {
      ok: true,
      grid: outGrid,
      restoredCount: totalRestored,
    };
  }

  const api = {
    createSession,
    validateVault,
    restoreText,
    restoreGrid,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.CellCloakPseudonymizer = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
