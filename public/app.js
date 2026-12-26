/**
 * MaskSheet Main Browser Controller
 *
 * Security invariants:
 * - Zero file or table contents ever leave the browser.
 * - Zero innerHTML with untrusted data (strictly textContent / DOM APIs).
 * - Pro feature gates verified against MaskSheetLicense.getLicenseState().
 */
(function () {
  'use strict';

  const Config = window.MaskSheetConfig;
  const I18n = window.MaskSheetI18n;
  const Encoding = window.MaskSheetEncoding;
  const Csv = window.MaskSheetCsv;
  const XlsxWriter = window.MaskSheetXlsxWriter;
  const XlsxReader = window.MaskSheetXlsxReader;
  const Cleaner = window.MaskSheetCleaner;
  const Pseudonymizer = window.MaskSheetPseudonymizer;
  const Recipes = window.MaskSheetRecipes;
  const License = window.MaskSheetLicense;

  const PRICING_FEATURES = {
    ja: {
      free: [
        '1ファイル・最大300行まで処理',
        'Shift-JIS / UTF-8 / EUC-JP 自動判別修復',
        'Mac濁点分離（NFD→NFC）修復・基本整形',
        '基本PIIマスク（メール/電話/カード/APIキー）',
        'UTF-8 BOM CSV ＆ AI用Markdownコピー',
      ],
      monthly: [
        '行数・複数ファイル一括処理 無制限',
        '日本実務PII（金額・インボイスT+13桁・住所・社名/〇〇様）',
        '一貫ダミー置換＆ローカル対応表ワンクリック可逆復元',
        '先頭ゼロ落ち防止ネイティブ .xlsx ＆ CP932出力',
        'あいまい名寄せ・重複統合＆変換レシピ保存',
      ],
      life: [
        'Pro 月額の全機能を買い切りで永続利用',
        '最大3端末までライセンス認証・解除が可能',
        '100%ブラウザローカル処理・外部Cookieゼロ',
        '変換レシピの保存・再利用',
      ],
    },
    en: {
      free: [
        '1 file · Up to 300 data rows',
        'Auto Shift-JIS / UTF-8 / EUC-JP mojibake repair',
        'macOS NFD → NFC dakuten repair & basic cleaning',
        'Basic PII redaction (Email / Phone / Card / API Keys)',
        'UTF-8 BOM CSV & Markdown copy for AI chat',
      ],
      monthly: [
        'Unlimited rows & multi-file batch processing',
        'Japan business PII (Amounts, Invoice T+13, Addresses, Orgs/Names)',
        'Consistent dummy tokens + 1-click local reversible restore',
        'Leading-zero-safe native .xlsx & CP932 (Shift-JIS) export',
        'Fuzzy deduplication (Nayose) & saved transform recipes',
      ],
      life: [
        'All Pro Monthly features with a one-time payment',
        'Activate & deactivate on up to 3 devices',
        '100% browser-local processing · Zero tracking cookies',
        'Reusable local transform recipes',
      ],
    },
  };

  const state = {
    locale: I18n.detectLocale(),
    isPro: false,
    activeTab: 'clean',
    // Loaded source files: [{ id, name, type: 'csv'|'xlsx', rawBytes, forcedEncoding, detectedEncoding, sheets, activeSheetIndex, rawGrid }]
    files: [],
    activeFileId: null,
    // Processed outputs synced with files: Map<fileId, { rawGrid, outputGrid, cleanStats, piiHits, cellDiffSet }>
    processed: new Map(),
    dedupColumns: new Set(),
    sessionVault: null,
    importedVault: null,
    toastTimer: null,
  };

  // ---- DOM helpers ----
  const $ = (id) => document.getElementById(id);

  function t(key, params) {
    return I18n.t(state.locale, key, params);
  }

  function showToast(msg, durationMs) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, durationMs || 3400);
  }

  function triggerDownload(bytesOrString, filename, mimeType) {
    const blob = bytesOrString instanceof Uint8Array
      ? new Blob([bytesOrString], { type: mimeType })
      : new Blob([String(bytesOrString)], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function baseNameWithoutExt(name) {
    return String(name || 'masksheet').replace(/\.[^.]+$/, '');
  }

  function todayStamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  }

  // ---- i18n Rendering ----
  function renderFeatureList(ulId, items) {
    const ul = $(ulId);
    if (!ul) return;
    ul.textContent = '';
    for (const text of items) {
      const li = document.createElement('li');
      li.textContent = text;
      ul.appendChild(li);
    }
  }

  function applyLocale() {
    document.documentElement.lang = state.locale;
    $('langJaBtn').classList.toggle('active', state.locale === 'ja');
    $('langEnBtn').classList.toggle('active', state.locale === 'en');

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) el.textContent = t(key);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.placeholder = t(key);
    });

    const pf = PRICING_FEATURES[state.locale] || PRICING_FEATURES.ja;
    renderFeatureList('freeFeaturesList', pf.free);
    renderFeatureList('proMonthlyFeaturesList', pf.monthly);
    renderFeatureList('proLifeFeaturesList', pf.life);

    updatePlanUI();
    renderRecipeSelect();
    updateVaultStatusUI();
    if (state.files.length > 0) {
      renderActiveFilePreview();
    }
  }

  function setLocale(next) {
    state.locale = next === 'en' ? 'en' : 'ja';
    try {
      localStorage.setItem('masksheet_locale', state.locale);
    } catch (_e) {}
    applyLocale();
    if (state.files.length > 0) processAllFiles();
  }

  // ---- Plan & License UI ----
  function updatePlanUI() {
    const badge = $('planBadge');
    badge.textContent = state.isPro ? t('navPlanPro') : t('navPlanFree');
    badge.classList.toggle('is-pro', state.isPro);

    const statusBanner = $('licenseStatusBanner');
    statusBanner.textContent = state.isPro ? t('licenseStatusPro') : t('licenseStatusFree');
    $('deactivateLicenseBtn').classList.toggle('hidden', !state.isPro);

    if (Config.CHECKOUT_URL_MONTHLY) $('buyMonthlyLink').href = Config.CHECKOUT_URL_MONTHLY;
    if (Config.CHECKOUT_URL_LIFETIME) $('buyLifetimeLink').href = Config.CHECKOUT_URL_LIFETIME;
  }

  function requireProOrPrompt() {
    if (state.isPro) return true;
    showToast(t('proLockedToast'));
    openLicenseModal();
    return false;
  }

  function openLicenseModal() {
    $('licenseFeedback').classList.add('hidden');
    const saved = License.getLicenseState();
    $('licenseKeyInput').value = saved.key || '';
    updatePlanUI();
    $('licenseModal').classList.remove('hidden');
  }

  function closeLicenseModal() {
    $('licenseModal').classList.add('hidden');
  }

  function mapLicenseError(code) {
    switch (code) {
      case 'EMPTY_KEY': return t('errEmptyKey');
      case 'WRONG_PRODUCT': return t('errWrongProduct');
      case 'EXPIRED': return t('errExpired');
      case 'ACTIVATION_LIMIT_REACHED': return t('errLimitReached');
      case 'NOT_CONFIGURED': return t('errNotConfigured');
      case 'NETWORK_ERROR': return t('errNetwork');
      default: return t('errInvalidKey');
    }
  }

  async function handleActivateLicense() {
    const key = $('licenseKeyInput').value.trim();
    const feedback = $('licenseFeedback');
    const btn = $('activateLicenseBtn');
    feedback.classList.add('hidden');
    btn.disabled = true;

    try {
      const res = await License.activateLicense(key);
      if (res.ok) {
        state.isPro = true;
        updatePlanUI();
        closeLicenseModal();
        showToast(t('activateSuccess'));
        if (state.files.length > 0) processAllFiles();
      } else {
        feedback.textContent = mapLicenseError(res.error);
        feedback.classList.remove('hidden');
      }
    } finally {
      btn.disabled = false;
    }
  }

  async function handleDeactivateLicense() {
    const btn = $('deactivateLicenseBtn');
    btn.disabled = true;
    try {
      const res = await License.deactivateLicense();
      state.isPro = false;
      $('licenseKeyInput').value = '';
      // Enforce Free limits immediately if Pro-only toggles were active
      enforceFreeControls();
      updatePlanUI();
      showToast(res && res.remoteDeactivated === false ? t('deactivateRemoteWarn') : t('deactivateSuccess'), 5000);
      if (state.files.length > 0) processAllFiles();
    } finally {
      btn.disabled = false;
    }
  }

  function enforceFreeControls() {
    if (state.isPro) return;
    $('optDedupEnable').checked = false;
    $('dedupControls').classList.add('hidden');
    $('piiModeSelect').value = 'mask';
    $('catInvoice').checked = false;
    $('catMoney').checked = false;
    $('catPostal').checked = false;
    $('catJpOrg').checked = false;
    $('optHeaderHints').checked = false;
    $('customTermsInput').value = '';
    if (state.files.length > 1) {
      state.files = state.files.slice(0, 1);
      state.activeFileId = state.files[0].id;
    }
  }

  // ---- Sample Data (Realistic Messy Japanese Business CSV with Shift-JIS & macOS NFD) ----
  function buildSampleFileItem() {
    // Include genuine macOS NFD decomposed dakuten (ハ\u3099, カ\u3099, タ\u3099) & Shift-JIS bytes!
    const sampleCsv = [
      '取引先コード,取引先名,担当者,メールアドレス,電話番号,郵便番号,住所,インボイス番号,請求金額,備考',
      '00101,株式会社山田商事,田中太郎様,taro.tanaka@yamada-shoji.co.jp,090-1234-5678,012-3456,東京都千代田区丸の内1-1-1,T1234567890123,"¥1,250,000",ハ\u3099ックアッフ\u309a完了・定期請求',
      '00101,(株)山田商事,田中太郎様,taro.tanaka@yamada-shoji.co.jp,０９０－１２３４－５６７８,012-3456,,T1234567890123,"¥1,250,000",重複登録テスト',
      '00102,合同会社サクラテック,佐藤花子様,hanako@sakuratech.jp,03-5555-0199,150-0002,大阪府大阪市北区梅田2-4-9,T9876543210987,"480,000円",テ\u3099ータ移行支援費',
      '00103,㈱山田商事,鈴木一郎様,ichiro@yamada-shoji.co.jp,080-9876-5432,001-0001,北海道札幌市北区北6条西4丁目,T1234567890123,"¥320,000",APIキー sk-proj-abcd1234567890efghijkl 要削除',
      '',
      '00104,有限会社ミライ企画,高橋健太様,kenta@mirai-kikaku.co.jp,0120-123-456,460-0008,愛知県名古屋市中区栄3-5-1,T5555666677778,85万円,カ\u3099イト\u3099作成・先頭ゼロ社員番号テスト',
    ].join('\r\n');

    // Encode sample as CP932 (Wait: NFD combining marks are not in CP932, so keep UTF-8 bytes
    // so both NFD repair and all Japanese PII features shine in the sample!)
    const bytes = Encoding.encodeUtf8(sampleCsv);
    const parsed = Csv.parseCsv(sampleCsv);
    return {
      id: `sample-${Date.now()}`,
      name: 'sample_japanese_invoices.csv',
      type: 'csv',
      rawBytes: bytes,
      forcedEncoding: 'auto',
      detectedEncoding: 'utf-8',
      sheets: null,
      activeSheetIndex: 0,
      rawGrid: parsed.grid,
    };
  }

  // ---- File Ingestion ----
  async function ingestFiles(fileList) {
    const incoming = Array.from(fileList || []);
    if (incoming.length === 0) return;

    const maxFiles = state.isPro ? 50 : Config.FREE_LIMITS.MAX_FILES;
    let toLoad = incoming;
    if (!state.isPro && incoming.length > maxFiles) {
      showToast(t('freeMultiFileNotice'));
      toLoad = incoming.slice(0, maxFiles);
    }

    const loadedItems = [];
    for (const file of toLoad) {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const lower = file.name.toLowerCase();

      if (lower.endsWith('.xlsx')) {
        try {
          const parsed = await XlsxReader.parseXlsx(bytes);
          loadedItems.push({
            id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            type: 'xlsx',
            rawBytes: bytes,
            forcedEncoding: 'xlsx',
            detectedEncoding: 'XLSX',
            sheets: parsed.sheets,
            activeSheetIndex: 0,
            rawGrid: parsed.sheets[0] ? parsed.sheets[0].grid : [],
          });
        } catch (_err) {
          showToast(t('errXlsxRead', { name: file.name }));
        }
      } else {
        const decoded = Encoding.detectAndDecode(bytes, 'auto');
        const parsed = Csv.parseCsv(decoded.text);
        loadedItems.push({
          id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          type: 'csv',
          rawBytes: bytes,
          forcedEncoding: 'auto',
          detectedEncoding: decoded.encoding,
          sheets: null,
          activeSheetIndex: 0,
          rawGrid: parsed.grid,
        });
      }
    }

    if (loadedItems.length === 0) return;

    if (!state.isPro) {
      state.files = [loadedItems[0]];
    } else {
      state.files = [...state.files, ...loadedItems].slice(0, 50);
    }
    state.activeFileId = loadedItems[0].id;
    state.dedupColumns.clear();
    renderFileQueue();
    renderSheetAndEncodingControls();
    processAllFiles();
  }

  function loadPastedText(text) {
    const clean = String(text || '');
    if (!clean.trim()) return;
    const bytes = Encoding.encodeUtf8(clean);
    const parsed = Csv.parseCsv(clean);
    const item = {
      id: `paste-${Date.now()}`,
      name: 'pasted_data.csv',
      type: 'csv',
      rawBytes: bytes,
      forcedEncoding: 'auto',
      detectedEncoding: 'utf-8',
      sheets: null,
      activeSheetIndex: 0,
      rawGrid: parsed.grid,
    };
    state.files = state.isPro ? [...state.files, item] : [item];
    state.activeFileId = item.id;
    state.dedupColumns.clear();
    renderFileQueue();
    renderSheetAndEncodingControls();
    processAllFiles();
  }

  function getActiveFile() {
    return state.files.find((f) => f.id === state.activeFileId) || state.files[0] || null;
  }

  function renderFileQueue() {
    const container = $('fileQueue');
    container.textContent = '';
    for (const f of state.files) {
      const chip = document.createElement('div');
      chip.className = 'file-chip' + (f.id === state.activeFileId ? ' active' : '');
      chip.addEventListener('click', () => {
        state.activeFileId = f.id;
        state.dedupColumns.clear();
        renderFileQueue();
        renderSheetAndEncodingControls();
        renderDedupColumnPills();
        renderActiveFilePreview();
      });

      const nameSpan = document.createElement('span');
      nameSpan.className = 'file-chip-name';
      nameSpan.textContent = f.name;

      const metaSpan = document.createElement('span');
      metaSpan.className = 'file-chip-meta';
      const dataRowEstimate = $('optHasHeader').checked ? Math.max(0, f.rawGrid.length - 1) : f.rawGrid.length;
      metaSpan.textContent = `${f.detectedEncoding.toUpperCase()} · ${dataRowEstimate} ${t('rowsSuffix')}`;

      chip.appendChild(nameSpan);
      chip.appendChild(metaSpan);
      container.appendChild(chip);
    }
  }

  function renderSheetAndEncodingControls() {
    const active = getActiveFile();
    if (!active) {
      $('encodingRow').classList.add('hidden');
      $('sheetRow').classList.add('hidden');
      return;
    }

    if (active.type === 'csv') {
      $('encodingRow').classList.remove('hidden');
      $('encodingSelect').value = active.forcedEncoding || 'auto';
      $('sheetRow').classList.add('hidden');
    } else {
      $('encodingRow').classList.add('hidden');
      const sel = $('sheetSelect');
      sel.textContent = '';
      (active.sheets || []).forEach((s, idx) => {
        const opt = document.createElement('option');
        opt.value = String(idx);
        opt.textContent = s.name;
        sel.appendChild(opt);
      });
      sel.value = String(active.activeSheetIndex || 0);
      $('sheetRow').classList.toggle('hidden', !(active.sheets && active.sheets.length > 1));
    }
  }

  function renderDedupColumnPills() {
    const container = $('dedupColPills');
    container.textContent = '';
    const active = getActiveFile();
    if (!active || !active.rawGrid || active.rawGrid.length === 0) return;

    const hasHeader = $('optHasHeader').checked;
    const firstRow = active.rawGrid[0];
    firstRow.forEach((colName, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'col-pill' + (state.dedupColumns.has(idx) ? ' selected' : '');
      btn.textContent = hasHeader && colName ? colName : `Col ${idx + 1}`;
      btn.addEventListener('click', () => {
        if (state.dedupColumns.has(idx)) state.dedupColumns.delete(idx);
        else state.dedupColumns.add(idx);
        renderDedupColumnPills();
        processAllFiles();
      });
      container.appendChild(btn);
    });
  }

  // ---- Pipeline Settings Snapshot ----
  function readCurrentSettings() {
    const pro = state.isPro;
    const customTermsText = pro ? $('customTermsInput').value : '';
    const customTerms = customTermsText
      .split(/[,\n、]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);

    return {
      repairNfd: $('optRepairNfd').checked,
      trimWhitespace: $('optTrim').checked,
      removeEmptyRows: $('optRemoveEmpty').checked,
      normalizeFullWidthAlnum: $('optHalfWidth').checked,
      formulaGuard: $('optFormulaGuard').checked,
      hasHeader: $('optHasHeader').checked,
      dedupEnabled: pro && $('optDedupEnable').checked,
      dedupMode: $('dedupModeSelect').value || 'merge',
      normalizeCorp: $('optNormCorp').checked,
      normalizeKana: $('optNormKana').checked,
      dedupColumns: Array.from(state.dedupColumns),
      piiEnabled: $('optPiiEnable').checked,
      piiMode: pro && $('piiModeSelect').value === 'dummy' ? 'dummy' : 'mask',
      useHeaderHints: pro && $('optHeaderHints').checked,
      customTermsText,
      customTerms,
      categories: {
        email: $('catEmail').checked,
        phone: $('catPhone').checked,
        card: $('catCard').checked,
        secrets: $('catSecrets').checked,
        invoice: pro && $('catInvoice').checked,
        money: pro && $('catMoney').checked,
        postal: pro && $('catPostal').checked,
        jpOrgName: pro && $('catJpOrg').checked,
        custom: pro && customTerms.length > 0,
      },
    };
  }

  function applySettingsToForm(s) {
    $('optRepairNfd').checked = s.repairNfd !== false;
    $('optTrim').checked = s.trimWhitespace !== false;
    $('optRemoveEmpty').checked = s.removeEmptyRows !== false;
    $('optHalfWidth').checked = Boolean(s.normalizeFullWidthAlnum);
    $('optDedupEnable').checked = state.isPro && Boolean(s.dedupEnabled);
    $('dedupControls').classList.toggle('hidden', !$('optDedupEnable').checked);
    $('dedupModeSelect').value = s.dedupMode || 'merge';
    $('optPiiEnable').checked = Boolean(s.piiEnabled);
    $('piiControls').classList.toggle('hidden', !$('optPiiEnable').checked);
    $('piiModeSelect').value = state.isPro && s.piiMode === 'dummy' ? 'dummy' : 'mask';
    $('optHeaderHints').checked = state.isPro && Boolean(s.useHeaderHints);
    $('customTermsInput').value = state.isPro ? (s.customTermsText || '') : '';

    const c = s.categories || {};
    $('catEmail').checked = c.email !== false;
    $('catPhone').checked = c.phone !== false;
    $('catCard').checked = c.card !== false;
    $('catSecrets').checked = c.secrets !== false;
    $('catInvoice').checked = state.isPro && Boolean(c.invoice);
    $('catMoney').checked = state.isPro && Boolean(c.money);
    $('catPostal').checked = state.isPro && Boolean(c.postal);
    $('catJpOrg').checked = state.isPro && Boolean(c.jpOrgName);
  }

  // ---- Core Processing Pipeline (Shared Pseudonymizer Session Across Multi-File Batch!) ----
  function processAllFiles() {
    state.processed.clear();
    const settings = readCurrentSettings();

    // Shared session guarantees consistent dummy tokens across multiple files in a Pro batch!
    const pseudoSession = settings.piiEnabled
      ? Pseudonymizer.createSession({
          locale: state.locale,
          mode: settings.piiMode,
          categories: settings.categories,
          customTerms: settings.customTerms,
        })
      : null;

    for (const file of state.files) {
      const cleanResult = Cleaner.cleanGrid(file.rawGrid, {
        hasHeader: settings.hasHeader,
        repairNfd: settings.repairNfd,
        trimWhitespace: settings.trimWhitespace,
        removeEmptyRows: settings.removeEmptyRows,
        normalizeFullWidthAlnum: settings.normalizeFullWidthAlnum,
        dedupEnabled: settings.dedupEnabled,
        dedupMode: settings.dedupMode,
        normalizeCorp: settings.normalizeCorp,
        normalizeKana: settings.normalizeKana,
        dedupColumns: settings.dedupColumns,
        locale: state.locale,
        maxDataRows: state.isPro ? Infinity : Config.FREE_LIMITS.MAX_DATA_ROWS,
      });

      let outputGrid = cleanResult.grid;
      let piiHits = 0;
      // Start with exact cell changes tracked by Cleaner (survives empty-row removal & deduplication!)
      const cellDiffSet = new Set(cleanResult.changedCells || []);

      if (pseudoSession) {
        const piiResult = pseudoSession.transformGrid(cleanResult.grid, {
          hasHeader: settings.hasHeader,
          useHeaderHints: settings.useHeaderHints,
          categories: settings.categories,
          customTerms: settings.customTerms,
        });
        outputGrid = piiResult.grid;
        piiHits = piiResult.totalHits;
        for (const item of piiResult.cellHits) {
          cellDiffSet.add(`${item.row}:${item.col}`);
        }
      }

      state.processed.set(file.id, {
        outputGrid,
        cleanStats: cleanResult.stats,
        piiHits,
        cellDiffSet,
      });
    }

    if (pseudoSession && settings.piiMode === 'dummy') {
      const vault = pseudoSession.exportVault();
      state.sessionVault = vault.entryCount > 0 ? vault : null;
    } else {
      state.sessionVault = null;
    }

    renderDedupColumnPills();
    renderActiveFilePreview();
    updateVaultStatusUI();
  }

  // ---- Safe Preview Table Rendering (Zero innerHTML) ----
  function renderActiveFilePreview() {
    const active = getActiveFile();
    const tableContainer = $('tableContainer');
    const freeBanner = $('freeLimitBanner');
    const previewCapNote = $('previewCapNote');

    const hasData = Boolean(active && state.processed.has(active.id));
    $('exportUtf8BomBtn').disabled = !hasData;
    $('copyMarkdownBtn').disabled = !hasData;
    $('copyTsvBtn').disabled = !hasData;
    $('exportXlsxBtn').disabled = !hasData;
    $('exportCp932Btn').disabled = !hasData;

    const showZip = state.files.length > 1;
    $('exportZipBtn').classList.toggle('hidden', !showZip);
    $('exportZipBtn').disabled = !hasData;

    const hasVault = Boolean(state.sessionVault && state.sessionVault.entryCount > 0);
    $('downloadVaultBtn').classList.toggle('hidden', !hasVault);
    $('downloadVaultBtn').disabled = !hasVault;
    $('goRestoreBtn').classList.toggle('hidden', !hasVault);

    if (!hasData) {
      $('statEncoding').textContent = '—';
      $('statRows').textContent = '0';
      $('statNfd').textContent = '0';
      $('statDedup').textContent = '0';
      $('statPii').textContent = '0';
      freeBanner.classList.add('hidden');
      previewCapNote.classList.add('hidden');
      tableContainer.textContent = '';
      const emptyDiv = document.createElement('div');
      emptyDiv.className = 'empty-state';
      emptyDiv.textContent = t('previewEmpty');
      tableContainer.appendChild(emptyDiv);
      return;
    }

    const res = state.processed.get(active.id);
    const grid = res.outputGrid;
    const stats = res.cleanStats;

    $('statEncoding').textContent = active.detectedEncoding.toUpperCase();
    $('statRows').textContent = String(stats.outputRows);
    $('statNfd').textContent = String(stats.nfdRepaired);
    $('statDedup').textContent = String(stats.duplicatesFound);
    $('statPii').textContent = String(res.piiHits);

    if (stats.truncatedByFreeLimit) {
      freeBanner.textContent = t('freeRowLimitBanner', { total: stats.totalRowsBeforeLimit });
      freeBanner.classList.remove('hidden');
    } else {
      freeBanner.classList.add('hidden');
    }

    const hasHeader = $('optHasHeader').checked;
    const highlight = $('optHighlightDiff').checked;
    const query = ($('searchInput').value || '').trim().toLowerCase();

    const headerRow = hasHeader && grid.length > 0 ? grid[0] : null;
    const bodyStart = hasHeader ? 1 : 0;
    const maxPreviewRows = 200;

    const table = document.createElement('table');
    table.className = 'data-table';

    if (headerRow) {
      const thead = document.createElement('thead');
      const tr = document.createElement('tr');
      const numTh = document.createElement('th');
      numTh.textContent = '#';
      tr.appendChild(numTh);
      headerRow.forEach((cell) => {
        const th = document.createElement('th');
        th.textContent = cell;
        th.title = cell;
        tr.appendChild(th);
      });
      thead.appendChild(tr);
      table.appendChild(thead);
    }

    const tbody = document.createElement('tbody');
    let renderedCount = 0;
    let totalMatching = 0;

    for (let r = bodyStart; r < grid.length; r++) {
      const row = grid[r];
      if (query) {
        const matches = row.some((c) => String(c).toLowerCase().includes(query));
        if (!matches) continue;
      }
      totalMatching++;
      if (renderedCount >= maxPreviewRows) continue;

      const tr = document.createElement('tr');
      const numTd = document.createElement('td');
      numTd.className = 'row-num';
      numTd.textContent = String(r - bodyStart + 1);
      tr.appendChild(numTd);

      for (let c = 0; c < row.length; c++) {
        const td = document.createElement('td');
        const val = row[c];
        td.textContent = val;
        td.title = val;
        if (highlight && res.cellDiffSet.has(`${r}:${c}`)) {
          td.classList.add('cell-changed');
        }
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
      renderedCount++;
    }

    table.appendChild(tbody);
    tableContainer.textContent = '';
    tableContainer.appendChild(table);
    previewCapNote.classList.toggle('hidden', totalMatching <= maxPreviewRows);
  }

  // ---- Export Actions ----
  function handleExportUtf8Bom() {
    const active = getActiveFile();
    if (!active) return;
    const res = state.processed.get(active.id);
    if (!res) return;
    const csvStr = Csv.stringifyCsv(res.outputGrid, {
      formulaGuard: $('optFormulaGuard').checked,
    });
    const bytes = Encoding.encodeUtf8Bom(csvStr);
    triggerDownload(bytes, `${baseNameWithoutExt(active.name)}_clean_utf8.csv`, 'text/csv;charset=utf-8');
  }

  async function handleCopyMarkdown() {
    const active = getActiveFile();
    if (!active) return;
    const res = state.processed.get(active.id);
    if (!res) return;
    const md = Csv.gridToMarkdown(res.outputGrid);
    try {
      await navigator.clipboard.writeText(md);
      showToast(t('copiedToast'));
    } catch (_e) {
      triggerDownload(Encoding.encodeUtf8(md), `${baseNameWithoutExt(active.name)}_ai.md`, 'text/markdown;charset=utf-8');
    }
  }

  async function handleCopyTsv() {
    const active = getActiveFile();
    if (!active) return;
    const res = state.processed.get(active.id);
    if (!res) return;
    const tsv = Csv.gridToTsv(res.outputGrid, { formulaGuard: $('optFormulaGuard').checked });
    try {
      await navigator.clipboard.writeText(tsv);
      showToast(t('copiedToast'));
    } catch (_e) {
      triggerDownload(Encoding.encodeUtf8Bom(tsv), `${baseNameWithoutExt(active.name)}.tsv`, 'text/tab-separated-values;charset=utf-8');
    }
  }

  function handleExportXlsx() {
    if (!requireProOrPrompt()) return;
    const active = getActiveFile();
    if (!active) return;
    const res = state.processed.get(active.id);
    if (!res) return;
    const xlsxBytes = XlsxWriter.buildTableXlsx(
      [{ name: baseNameWithoutExt(active.name), grid: res.outputGrid }],
      { hasHeader: $('optHasHeader').checked, formulaGuard: $('optFormulaGuard').checked }
    );
    triggerDownload(
      xlsxBytes,
      `${baseNameWithoutExt(active.name)}_clean.xlsx`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
  }

  function handleExportCp932() {
    if (!requireProOrPrompt()) return;
    const active = getActiveFile();
    if (!active) return;
    const res = state.processed.get(active.id);
    if (!res) return;
    const csvStr = Csv.stringifyCsv(res.outputGrid, {
      formulaGuard: $('optFormulaGuard').checked,
    });
    const encoded = Encoding.encodeCp932(csvStr);
    if (encoded.unmappableCount > 0) {
      showToast(t('cp932Warning', { count: encoded.unmappableCount }), 5000);
    }
    triggerDownload(encoded.bytes, `${baseNameWithoutExt(active.name)}_cp932.csv`, 'text/csv;charset=shift_jis');
  }

  function handleExportZip() {
    if (!requireProOrPrompt()) return;
    const entries = [];
    const formulaGuard = $('optFormulaGuard').checked;
    const hasHeader = $('optHasHeader').checked;

    state.files.forEach((f, idx) => {
      const res = state.processed.get(f.id);
      if (!res) return;
      const base = `${String(idx + 1).padStart(2, '0')}_${baseNameWithoutExt(f.name)}`;
      const csvBytes = Encoding.encodeUtf8Bom(Csv.stringifyCsv(res.outputGrid, { formulaGuard }));
      const xlsxBytes = XlsxWriter.buildTableXlsx(
        [{ name: baseNameWithoutExt(f.name), grid: res.outputGrid }],
        { hasHeader, formulaGuard }
      );
      entries.push({ name: `csv_utf8_bom/${base}.csv`, data: csvBytes });
      entries.push({ name: `xlsx_zero_safe/${base}.xlsx`, data: xlsxBytes });
    });

    if (entries.length === 0) return;
    const zipBytes = XlsxWriter.buildZip(entries);
    triggerDownload(zipBytes, `masksheet_batch_${todayStamp()}.zip`, 'application/zip');
  }

  function handleDownloadVault() {
    if (!requireProOrPrompt()) return;
    if (!state.sessionVault) return;
    const jsonStr = JSON.stringify(state.sessionVault, null, 2);
    triggerDownload(Encoding.encodeUtf8(jsonStr), `masksheet-mapping-${todayStamp()}.json`, 'application/json;charset=utf-8');
  }

  // ---- Recipes ----
  function renderRecipeSelect() {
    const sel = $('recipeSelect');
    const currentVal = sel.value;
    sel.textContent = '';

    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = t('recipeSelectDefault');
    sel.appendChild(defOpt);

    const all = Recipes.listAllRecipes();
    for (const r of all) {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = r.builtin ? (state.locale === 'ja' ? r.nameJa : r.nameEn) : `★ ${r.name}`;
      sel.appendChild(opt);
    }

    if (currentVal && all.some((r) => r.id === currentVal)) {
      sel.value = currentVal;
    }
    updateDeleteRecipeBtn();
  }

  function updateDeleteRecipeBtn() {
    const id = $('recipeSelect').value;
    const isCustom = id.startsWith('custom-');
    $('deleteRecipeBtn').classList.toggle('hidden', !isCustom);
  }

  function handleApplyRecipe() {
    const id = $('recipeSelect').value;
    if (!id) return;
    const recipe = Recipes.listAllRecipes().find((r) => r.id === id);
    if (!recipe) return;
    if (recipe.proOnly && !requireProOrPrompt()) return;
    applySettingsToForm(recipe.settings);
    processAllFiles();
  }

  function handleSaveRecipe() {
    if (!requireProOrPrompt()) return;
    const name = window.prompt(t('recipeNamePrompt'));
    if (!name || !name.trim()) return;
    const res = Recipes.addRecipe(name.trim(), readCurrentSettings());
    if (res.ok) {
      renderRecipeSelect();
      $('recipeSelect').value = res.recipe.id;
      updateDeleteRecipeBtn();
    }
  }

  function handleDeleteRecipe() {
    const id = $('recipeSelect').value;
    if (!id.startsWith('custom-')) return;
    Recipes.deleteRecipe(id);
    renderRecipeSelect();
  }

  // ---- Reversible Restore Tab (Pro) ----
  function getActiveVault() {
    return state.importedVault || state.sessionVault || null;
  }

  function updateVaultStatusUI() {
    const el = $('vaultStatusText');
    const vault = getActiveVault();
    if (vault && Array.isArray(vault.entries) && vault.entries.length > 0) {
      el.textContent = t('vaultStatusActive', { count: vault.entries.length });
    } else {
      el.textContent = t('vaultStatusEmpty');
    }
  }

  async function handleVaultFileSelected(file) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      showToast(t('errVaultTooLarge'));
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const check = Pseudonymizer.validateVault(parsed);
      if (!check.ok) {
        showToast(t('errVaultInvalid'));
        return;
      }
      state.importedVault = { version: 1, entries: check.entries, entryCount: check.entries.length };
      updateVaultStatusUI();
      showToast(t('vaultLoadedToast', { count: check.entries.length }));
    } catch (_e) {
      showToast(t('errVaultInvalid'));
    }
  }

  function handleRunRestoreText() {
    if (!requireProOrPrompt()) return;
    const vault = getActiveVault();
    if (!vault) {
      showToast(t('vaultStatusEmpty'));
      return;
    }
    const input = $('restoreInput').value;
    const res = Pseudonymizer.restoreText(input, vault);
    $('restoreOutput').value = res.text;
    $('copyRestoredBtn').disabled = !res.text;
    $('downloadRestoredTxtBtn').disabled = !res.text;
    showToast(t('restoredToast', { count: res.restoredCount }));
  }

  async function handleRestoreFile(file) {
    if (!file) return;
    if (!requireProOrPrompt()) return;
    const vault = getActiveVault();
    if (!vault) {
      showToast(t('vaultStatusEmpty'));
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const lower = file.name.toLowerCase();
      const hasHeader = $('optHasHeader').checked;
      const formulaGuard = $('optFormulaGuard').checked;

      if (lower.endsWith('.xlsx')) {
        const parsed = await XlsxReader.parseXlsx(bytes);
        let totalRestored = 0;
        const restoredSheets = parsed.sheets.map((s) => {
          const rr = Pseudonymizer.restoreGrid(s.grid, vault);
          totalRestored += rr.restoredCount;
          return { name: s.name, grid: rr.grid };
        });
        const outBytes = XlsxWriter.buildTableXlsx(restoredSheets, { hasHeader, formulaGuard });
        triggerDownload(
          outBytes,
          `${baseNameWithoutExt(file.name)}_restored.xlsx`,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        showToast(t('restoredToast', { count: totalRestored }));
      } else {
        const decoded = Encoding.detectAndDecode(bytes, 'auto');
        const parsed = Csv.parseCsv(decoded.text);
        const rr = Pseudonymizer.restoreGrid(parsed.grid, vault);
        const csvOut = Csv.stringifyCsv(rr.grid, { formulaGuard });
        triggerDownload(
          Encoding.encodeUtf8Bom(csvOut),
          `${baseNameWithoutExt(file.name)}_restored.csv`,
          'text/csv;charset=utf-8'
        );
        showToast(t('restoredToast', { count: rr.restoredCount }));
      }
    } catch (_err) {
      showToast(t('errXlsxRead', { name: file.name }));
    }
  }

  // ---- Tab Switching ----
  function switchTab(tab) {
    state.activeTab = tab;
    const isClean = tab === 'clean';
    $('tabCleanBtn').classList.toggle('active', isClean);
    $('tabCleanBtn').setAttribute('aria-selected', String(isClean));
    $('tabRestoreBtn').classList.toggle('active', !isClean);
    $('tabRestoreBtn').setAttribute('aria-selected', String(!isClean));
    $('cleanWorkspace').classList.toggle('hidden', !isClean);
    $('restoreWorkspace').classList.toggle('hidden', isClean);
    if (!isClean) updateVaultStatusUI();
  }

  // ---- Event Wiring ----
  function bindEvents() {
    $('langJaBtn').addEventListener('click', () => setLocale('ja'));
    $('langEnBtn').addEventListener('click', () => setLocale('en'));

    $('tabCleanBtn').addEventListener('click', () => switchTab('clean'));
    $('tabRestoreBtn').addEventListener('click', () => switchTab('restore'));
    $('goRestoreBtn').addEventListener('click', () => switchTab('restore'));

    // License modal
    $('openLicenseBtn').addEventListener('click', openLicenseModal);
    $('pricingLicenseBtn').addEventListener('click', openLicenseModal);
    $('closeLicenseModalBtn').addEventListener('click', closeLicenseModal);
    $('licenseModal').addEventListener('click', (e) => {
      if (e.target === $('licenseModal')) closeLicenseModal();
    });
    $('activateLicenseBtn').addEventListener('click', handleActivateLicense);
    $('deactivateLicenseBtn').addEventListener('click', handleDeactivateLicense);
    $('licenseKeyInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleActivateLicense();
    });

    // Dropzone & file input
    const dropzone = $('dropzone');
    const fileInput = $('fileInput');
    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('drag-over');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag-over');
      if (e.dataTransfer && e.dataTransfer.files) ingestFiles(e.dataTransfer.files);
    });
    fileInput.addEventListener('change', (e) => {
      if (e.target.files) ingestFiles(e.target.files);
      fileInput.value = '';
    });

    $('loadSampleBtn').addEventListener('click', () => {
      const sample = buildSampleFileItem();
      state.files = [sample];
      state.activeFileId = sample.id;
      state.dedupColumns.clear();
      renderFileQueue();
      renderSheetAndEncodingControls();
      processAllFiles();
    });

    // Paste modal
    $('openPasteBtn').addEventListener('click', () => {
      $('pasteTextarea').value = '';
      $('pasteModal').classList.remove('hidden');
      $('pasteTextarea').focus();
    });
    const closePaste = () => $('pasteModal').classList.add('hidden');
    $('closePasteModalBtn').addEventListener('click', closePaste);
    $('cancelPasteBtn').addEventListener('click', closePaste);
    $('confirmPasteBtn').addEventListener('click', () => {
      loadPastedText($('pasteTextarea').value);
      closePaste();
    });

    $('clearFilesBtn').addEventListener('click', () => {
      state.files = [];
      state.activeFileId = null;
      state.processed.clear();
      state.dedupColumns.clear();
      state.sessionVault = null;
      renderFileQueue();
      renderSheetAndEncodingControls();
      renderActiveFilePreview();
      updateVaultStatusUI();
    });

    // Encoding re-decode & sheet switch
    $('encodingSelect').addEventListener('change', () => {
      const active = getActiveFile();
      if (!active || active.type !== 'csv') return;
      active.forcedEncoding = $('encodingSelect').value;
      const decoded = Encoding.detectAndDecode(active.rawBytes, active.forcedEncoding);
      active.detectedEncoding = decoded.encoding;
      active.rawGrid = Csv.parseCsv(decoded.text).grid;
      renderFileQueue();
      processAllFiles();
    });

    $('sheetSelect').addEventListener('change', () => {
      const active = getActiveFile();
      if (!active || active.type !== 'xlsx') return;
      const idx = parseInt($('sheetSelect').value, 10) || 0;
      active.activeSheetIndex = idx;
      active.rawGrid = active.sheets[idx] ? active.sheets[idx].grid : [];
      state.dedupColumns.clear();
      renderFileQueue();
      processAllFiles();
    });

    // Cleaning checkboxes
    ['optRepairNfd', 'optTrim', 'optRemoveEmpty', 'optHalfWidth', 'optFormulaGuard', 'optHasHeader'].forEach((id) => {
      $(id).addEventListener('change', () => processAllFiles());
    });

    // Dedup (Pro)
    $('optDedupEnable').addEventListener('change', (e) => {
      if (e.target.checked && !requireProOrPrompt()) {
        e.target.checked = false;
        return;
      }
      $('dedupControls').classList.toggle('hidden', !e.target.checked);
      processAllFiles();
    });
    ['dedupModeSelect', 'optNormCorp', 'optNormKana'].forEach((id) => {
      $(id).addEventListener('change', () => processAllFiles());
    });

    // PII controls
    $('optPiiEnable').addEventListener('change', (e) => {
      $('piiControls').classList.toggle('hidden', !e.target.checked);
      processAllFiles();
    });

    $('piiModeSelect').addEventListener('change', (e) => {
      if (e.target.value === 'dummy' && !requireProOrPrompt()) {
        e.target.value = 'mask';
        return;
      }
      processAllFiles();
    });

    ['catEmail', 'catPhone', 'catCard', 'catSecrets'].forEach((id) => {
      $(id).addEventListener('change', () => processAllFiles());
    });

    ['catInvoice', 'catMoney', 'catPostal', 'catJpOrg', 'optHeaderHints'].forEach((id) => {
      $(id).addEventListener('change', (e) => {
        if (e.target.checked && !requireProOrPrompt()) {
          e.target.checked = false;
          return;
        }
        processAllFiles();
      });
    });

    let customTermsDebounce = null;
    $('customTermsInput').addEventListener('input', (e) => {
      if (e.target.value && !state.isPro) {
        e.target.value = '';
        requireProOrPrompt();
        return;
      }
      clearTimeout(customTermsDebounce);
      customTermsDebounce = setTimeout(() => processAllFiles(), 220);
    });

    // Recipes
    $('recipeSelect').addEventListener('change', updateDeleteRecipeBtn);
    $('applyRecipeBtn').addEventListener('click', handleApplyRecipe);
    $('saveRecipeBtn').addEventListener('click', handleSaveRecipe);
    $('deleteRecipeBtn').addEventListener('click', handleDeleteRecipe);

    // Preview toolbar
    $('optHighlightDiff').addEventListener('change', renderActiveFilePreview);
    $('searchInput').addEventListener('input', renderActiveFilePreview);

    // Exports
    $('exportUtf8BomBtn').addEventListener('click', handleExportUtf8Bom);
    $('copyMarkdownBtn').addEventListener('click', handleCopyMarkdown);
    $('copyTsvBtn').addEventListener('click', handleCopyTsv);
    $('exportXlsxBtn').addEventListener('click', handleExportXlsx);
    $('exportCp932Btn').addEventListener('click', handleExportCp932);
    $('exportZipBtn').addEventListener('click', handleExportZip);
    $('downloadVaultBtn').addEventListener('click', handleDownloadVault);

    // Restore tab
    $('loadVaultFileBtn').addEventListener('click', () => $('vaultFileInput').click());
    $('vaultFileInput').addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) handleVaultFileSelected(e.target.files[0]);
      $('vaultFileInput').value = '';
    });
    $('runRestoreTextBtn').addEventListener('click', handleRunRestoreText);
    $('copyRestoredBtn').addEventListener('click', async () => {
      const txt = $('restoreOutput').value;
      if (!txt) return;
      try {
        await navigator.clipboard.writeText(txt);
        showToast(t('copiedToast'));
      } catch (_e) {}
    });
    $('downloadRestoredTxtBtn').addEventListener('click', () => {
      const txt = $('restoreOutput').value;
      if (!txt) return;
      triggerDownload(Encoding.encodeUtf8(txt), `masksheet_restored_${todayStamp()}.txt`, 'text/plain;charset=utf-8');
    });
    $('restoreFileBtn').addEventListener('click', () => {
      if (!requireProOrPrompt()) return;
      $('restoreFileInput').click();
    });
    $('restoreFileInput').addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) handleRestoreFile(e.target.files[0]);
      $('restoreFileInput').value = '';
    });
  }

  // ---- Init ----
  async function init() {
    const initial = License.getLicenseState();
    state.isPro = Boolean(initial.active);
    bindEvents();
    applyLocale();
    renderActiveFilePreview();

    // Background revalidation if stale (>= 7 days)
    if (initial.active) {
      const refreshed = await License.refreshLicenseIfStale();
      if (Boolean(refreshed.active) !== state.isPro) {
        state.isPro = Boolean(refreshed.active);
        if (!state.isPro) enforceFreeControls();
        updatePlanUI();
      }
    }
  }

  init();
})();
