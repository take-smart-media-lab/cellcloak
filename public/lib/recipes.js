/**
 * MaskSheet Transform Recipes (Presets) Manager
 *
 * Stores reusable cleaning + deduplication + PII masking pipelines locally in localStorage.
 * Pro feature for custom save/import/export; includes built-in starter recipes.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'masksheet_recipes_v1';

  const BUILTIN_RECIPES = [
    {
      id: 'builtin-accounting-fix',
      builtin: true,
      proOnly: false,
      nameJa: '基本: 文字化け修復＆Excel安全整形',
      nameEn: 'Basic: Mojibake Repair & Clean Format',
      settings: {
        repairNfd: true,
        trimWhitespace: true,
        removeEmptyRows: true,
        normalizeFullWidthAlnum: false,
        dedupEnabled: false,
        dedupMode: 'merge',
        piiEnabled: false,
        piiMode: 'mask',
        useHeaderHints: false,
        categories: {
          email: true,
          phone: true,
          card: true,
          secrets: true,
          invoice: false,
          postal: false,
          money: false,
          jpOrgName: false,
          custom: false,
        },
      },
    },
    {
      id: 'builtin-ai-full-pseudo',
      builtin: true,
      proOnly: true,
      nameJa: 'Pro: 生成AI投入前の完全ダミー置換（可逆復元対応）',
      nameEn: 'Pro: Full AI Pseudonymization (Reversible)',
      settings: {
        repairNfd: true,
        trimWhitespace: true,
        removeEmptyRows: true,
        normalizeFullWidthAlnum: false,
        dedupEnabled: false,
        dedupMode: 'merge',
        piiEnabled: true,
        piiMode: 'dummy',
        useHeaderHints: true,
        categories: {
          email: true,
          phone: true,
          card: true,
          secrets: true,
          invoice: true,
          postal: true,
          money: true,
          jpOrgName: true,
          custom: true,
        },
      },
    },
    {
      id: 'builtin-crm-nayose',
      builtin: true,
      proOnly: true,
      nameJa: 'Pro: 取引先リスト名寄せ＆重複統合',
      nameEn: 'Pro: Customer List Fuzzy Deduplication & Merge',
      settings: {
        repairNfd: true,
        trimWhitespace: true,
        removeEmptyRows: true,
        normalizeFullWidthAlnum: true,
        dedupEnabled: true,
        dedupMode: 'merge',
        piiEnabled: false,
        piiMode: 'dummy',
        useHeaderHints: false,
        categories: {
          email: true,
          phone: true,
          card: true,
          secrets: true,
          invoice: true,
          postal: true,
          money: false,
          jpOrgName: true,
          custom: true,
        },
      },
    },
  ];

  function getStorage(customStorage) {
    if (customStorage) return customStorage;
    if (typeof localStorage !== 'undefined') return localStorage;
    return null;
  }

  function sanitizeRecipeSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const c = s.categories && typeof s.categories === 'object' ? s.categories : {};
    return {
      repairNfd: s.repairNfd !== false,
      trimWhitespace: s.trimWhitespace !== false,
      removeEmptyRows: s.removeEmptyRows !== false,
      normalizeFullWidthAlnum: Boolean(s.normalizeFullWidthAlnum),
      dedupEnabled: Boolean(s.dedupEnabled),
      dedupMode: ['merge', 'remove', 'mark'].includes(s.dedupMode) ? s.dedupMode : 'merge',
      piiEnabled: Boolean(s.piiEnabled),
      piiMode: s.piiMode === 'dummy' ? 'dummy' : 'mask',
      useHeaderHints: Boolean(s.useHeaderHints),
      customTermsText: typeof s.customTermsText === 'string' ? s.customTermsText.slice(0, 2000) : '',
      categories: {
        email: c.email !== false,
        phone: c.phone !== false,
        card: c.card !== false,
        secrets: c.secrets !== false,
        invoice: Boolean(c.invoice),
        postal: Boolean(c.postal),
        money: Boolean(c.money),
        jpOrgName: Boolean(c.jpOrgName),
        custom: Boolean(c.custom),
      },
    };
  }

  function loadCustomRecipes(customStorage) {
    const storage = getStorage(customStorage);
    if (!storage) return [];
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((r) => r && typeof r === 'object' && typeof r.id === 'string' && typeof r.name === 'string')
        .map((r) => ({
          id: r.id,
          name: r.name.slice(0, 80),
          builtin: false,
          createdAt: r.createdAt || '',
          settings: sanitizeRecipeSettings(r.settings),
        }));
    } catch (_e) {
      return [];
    }
  }

  function saveCustomRecipes(list, customStorage) {
    const storage = getStorage(customStorage);
    if (!storage) return false;
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(list));
      return true;
    } catch (_e) {
      return false;
    }
  }

  function addRecipe(name, settings, customStorage) {
    const cleanName = String(name || '').trim().slice(0, 80);
    if (!cleanName) return { ok: false, error: 'EMPTY_NAME' };
    const list = loadCustomRecipes(customStorage);
    const recipe = {
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      builtin: false,
      createdAt: new Date().toISOString(),
      settings: sanitizeRecipeSettings(settings),
    };
    list.unshift(recipe);
    saveCustomRecipes(list.slice(0, 50), customStorage);
    return { ok: true, recipe, list };
  }

  function deleteRecipe(id, customStorage) {
    const list = loadCustomRecipes(customStorage).filter((r) => r.id !== id);
    saveCustomRecipes(list, customStorage);
    return list;
  }

  function listAllRecipes(customStorage) {
    return [...BUILTIN_RECIPES, ...loadCustomRecipes(customStorage)];
  }

  const api = {
    BUILTIN_RECIPES,
    loadCustomRecipes,
    addRecipe,
    deleteRecipe,
    listAllRecipes,
    sanitizeRecipeSettings,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.MaskSheetRecipes = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
