/**
 * CellCloak Main Browser Controller (Top-Down 3-Step Studio)
 *
 * Security invariants:
 * - Zero file or table contents ever leave the browser.
 * - Zero innerHTML with untrusted data (strictly textContent / DOM APIs).
 * - Pro feature gates verified against CellCloakLicense.getLicenseState().
 */
(function () {
  'use strict';

  const Config = window.CellCloakConfig;
  const I18n = window.CellCloakI18n;
  const Encoding = window.CellCloakEncoding;
  const Csv = window.CellCloakCsv;
  const XlsxWriter = window.CellCloakXlsxWriter;
  const XlsxReader = window.CellCloakXlsxReader;
  const Cleaner = window.CellCloakCleaner;
  const Detector = window.CellCloakDetector;
  const Pseudonymizer = window.CellCloakPseudonymizer;
  const Recipes = window.CellCloakRecipes;
  const License = window.CellCloakLicense;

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
      comparison: [
        ['ファイル数・データ行数', '1ファイル・最大300行', '複数ファイル一括・無制限'],
        ['文字化け・Mac濁点(NFD→NFC)修復', '対応（Shift-JIS / UTF-8 / EUC-JP）', '対応 + CP932(Shift-JIS)出力'],
        ['先頭ゼロ落ち防止 .xlsx 出力', '非対応（UTF-8 BOM CSVのみ）', '対応（明示的文字列書式）'],
        ['あいまい名寄せ（株式会社/(株)/㈱統合）', '非対応', '対応（統合・削除・マーク列）'],
        ['PII（個人情報）検出範囲', '基本4種（メール/電話/カード/APIキー）', '日本実務フル（金額/T+13桁/住所/社名・様/カスタム）'],
        ['AI向け一貫ダミー置換 ＆ 1クリック可逆復元', '固定マスクのみ（復元不可）', '対応（テキスト・CSV・XLSX可逆復元）'],
        ['変換レシピ（プリセット）保存', '組み込みプリセットのみ', 'カスタム保存・再利用 無制限'],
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
      comparison: [
        ['Files & Row Limit', '1 file · up to 300 rows', 'Unlimited multi-file batch & rows'],
        ['Mojibake & macOS NFD Repair', 'Shift-JIS / UTF-8 / EUC-JP decode', 'All + CP932 (Shift-JIS) CSV export'],
        ['Leading-Zero-Safe .xlsx Export', 'UTF-8 BOM CSV only', 'Native .xlsx with text-locked zeros'],
        ['Fuzzy Deduplication (Nayose)', '—', 'Merge / Remove / Mark duplicates'],
        ['PII Detection Scope', 'Basic 4 (Email/Phone/Card/Secrets)', 'Full JP Business (Money/T+13/Address/Org/Custom)'],
        ['Consistent Dummy & 1-Click Restore', 'Fixed redaction only', 'Full round-trip Text / CSV / XLSX restore'],
        ['Transform Recipes', 'Built-in only', 'Save & reuse unlimited custom recipes'],
      ],
    },
  };

  const MAX_INPUT_FILE_BYTES = 50 * 1024 * 1024; // 50 MB per input file
  const BLOCKED_BINARY_EXT_RE = /\.(?:xls|xlsb|xlsm|pdf|doc|docx|ppt|pptx|png|jpe?g|gif|webp|bmp|ico|mp3|mp4|mov|zip|7z|rar|gz|tar|exe|dll|dmg)$/i;

  const DEMO_RESTORE_VAULT = {
    version: 1,
    product: 'CellCloak',
    entries: [
      { token: '会社_001', original: '株式会社山田商事', category: 'jpOrgName' },
      { token: '人物_001', original: '田中太郎', category: 'jpPerson' },
      { token: '[金額_001]', original: '¥1,250,000', category: 'money' },
      { token: 'T0000000000001', original: 'T1234567890123', category: 'invoice' },
      { token: 'user_001@example.invalid', original: 'taro.tanaka@yamada-shoji.co.jp', category: 'email' },
    ],
  };

  const DEMO_RESTORE_VAULT_EN = {
    version: 1,
    product: 'CellCloak',
    entries: [
      { token: 'Company_001', original: 'Northwind Trading Co.', category: 'jpOrgName' },
      { token: 'Person_001', original: 'Alex Morgan', category: 'jpPerson' },
      { token: '[AMOUNT_001]', original: '$12,500.00', category: 'money' },
      { token: 'T0000000000001', original: 'T1234567890123', category: 'invoice' },
      { token: 'user_001@example.invalid', original: 'alex.morgan@northwind.example', category: 'email' },
    ],
  };

  function getDemoRestoreVault() {
    return state.locale === 'en' ? DEMO_RESTORE_VAULT_EN : DEMO_RESTORE_VAULT;
  }

  const state = {
    locale: I18n.detectLocale(),
    isPro: false,
    activeTab: 'clean',
    purpose: 'ai', // 'fix' | 'ai' | 'nayose'
    previewMode: 'diff', // 'diff' | 'after' | 'before'
    isRestoreDemo: false,
    files: [],
    activeFileId: null,
    processed: new Map(),
    dedupColumns: new Set(),
    sessionVault: null,
    importedVault: null,
    toastTimer: null,
  };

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
    return String(name || 'cellcloak').replace(/\.[^.]+$/, '');
  }

  function sanitizeArchiveSegment(name, fallback) {
    const cleaned = String(name || fallback || 'file')
      .replace(/[\x00-\x1f\x7f]/g, '')
      .replace(/[\\/]+/g, '_')
      .replace(/\.\.+/g, '_')
      .replace(/[:*?"<>|]/g, '_')
      .replace(/^[\s._]+|[\s._]+$/g, '')
      .slice(0, 80);
    return cleaned || fallback || 'file';
  }

  function isUnsupportedBinaryBytes(bytes, lowerName) {
    if (BLOCKED_BINARY_EXT_RE.test(lowerName)) return true;
    if (!bytes || bytes.length < 4) return false;
    // OLE2 (.xls/.doc), PDF (%PDF), PNG, JPEG, ZIP (non-.xlsx)
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return true;
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return true;
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true;
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return true;
    // Check for NUL bytes in non-UTF-16 files (binary executable / random binary)
    const hasUtf16Bom =
      (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
    if (!hasUtf16Bom) {
      const sampleLen = Math.min(bytes.length, 4096);
      for (let i = 0; i < sampleLen; i++) {
        if (bytes[i] === 0x00) return true;
      }
    }
    return false;
  }

  function todayStamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  }

  function visualizeNfdMarks(str) {
    return String(str || '').replace(/\u3099/g, '゛').replace(/\u309a/g, '゜');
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

  function renderComparisonTable(rows) {
    const tbody = $('comparisonBody');
    if (!tbody) return;
    tbody.textContent = '';
    for (const [feat, freeVal, proVal] of rows) {
      const tr = document.createElement('tr');
      const td1 = document.createElement('td');
      td1.textContent = feat;
      const td2 = document.createElement('td');
      td2.textContent = freeVal;
      const td3 = document.createElement('td');
      td3.className = 'cmp-pro';
      td3.textContent = proVal;
      tr.appendChild(td1);
      tr.appendChild(td2);
      tr.appendChild(td3);
      tbody.appendChild(tr);
    }
  }

  function applyLocale() {
    document.documentElement.lang = state.locale;
    document.title = t('pageTitle');
    $('langJaBtn').classList.toggle('active', state.locale === 'ja');
    $('langEnBtn').classList.toggle('active', state.locale === 'en');

    const shareLink = $('shareXLink');
    if (shareLink) {
      const shareText = state.locale === 'en'
        ? 'Repair Shift-JIS/macOS CSVs, lock leading zeros, and cloak/restore spreadsheets for ChatGPT & Claude 100% locally in your browser — CellCloak by @Takeappproject'
        : 'CSV・Excelの文字化け修復・先頭ゼロ保持・生成AI向け可逆ダミー置換が100%ブラウザ完結（送信ゼロ）でできる CellCloak by @Takeappproject';
      const siteUrl = `${((Config && Config.SITE_ORIGIN) || 'https://cellcloak.takeappproject.com').replace(/\/+$/, '')}/`;
      shareLink.href = `https://x.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(siteUrl)}`;
    }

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
    renderComparisonTable(pf.comparison);

    updatePlanUI();
    updatePurposeNotice();
    renderRecipeSelect();
    updateAdvancedSummaryBadge();
    updateVaultStatusUI();
    renderActiveFilePreview();
  }

  function setLocale(next) {
    state.locale = next === 'en' ? 'en' : 'ja';
    try {
      localStorage.setItem('cellcloak_locale', state.locale);
    } catch (_e) {}
    if (state.files.length === 1 && state.files[0].isSample) {
      const refreshedSample = buildSampleFileItem();
      state.files = [refreshedSample];
      state.activeFileId = refreshedSample.id;
      renderFileQueue();
    }
    applyLocale();
    if (state.files.length > 0) processAllFiles();
  }

  // ---- Plan & License UI ----
  function updatePlanUI() {
    const badge = $('planBadge');
    badge.textContent = state.isPro ? t('navPlanPro') : t('navPlanFree');
    badge.classList.toggle('is-pro', state.isPro);

    $('licenseStatusBanner').textContent = state.isPro ? t('licenseStatusPro') : t('licenseStatusFree');
    $('deactivateLicenseBtn').classList.toggle('hidden', !state.isPro);
    $('modalUpgradeBox').classList.toggle('hidden', state.isPro);

    if (Config.CHECKOUT_URL_MONTHLY) {
      $('buyMonthlyLink').href = Config.CHECKOUT_URL_MONTHLY;
      $('modalBuyMonthlyLink').href = Config.CHECKOUT_URL_MONTHLY;
    }
    if (Config.CHECKOUT_URL_LIFETIME) {
      $('buyLifetimeLink').href = Config.CHECKOUT_URL_LIFETIME;
      $('modalBuyLifetimeLink').href = Config.CHECKOUT_URL_LIFETIME;
    }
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
        selectPurpose(state.purpose, { loadSample: false, scroll: false });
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
    const feedback = $('licenseFeedback');
    feedback.classList.add('hidden');
    btn.disabled = true;
    try {
      const res = await License.deactivateLicense();
      if (res && res.remoteDeactivated === false) {
        feedback.textContent = t('deactivateRemoteWarn');
        feedback.classList.remove('hidden');
        showToast(t('deactivateRemoteWarn'), 6000);
        return;
      }
      state.isPro = false;
      $('licenseKeyInput').value = '';
      enforceFreeControls();
      updatePlanUI();
      showToast(t('deactivateSuccess'), 5000);
      if (state.files.length > 0) processAllFiles();
    } finally {
      btn.disabled = false;
    }
  }

  function syncToolbarVisibility() {
    const dedupOn = $('optDedupEnable').checked;
    $('dedupModeSelect').classList.toggle('hidden', !dedupOn);
    $('dedupControls').classList.toggle('hidden', !dedupOn);
    $('dedupOffNote').classList.toggle('hidden', dedupOn);

    const piiOn = $('optPiiEnable').checked;
    $('piiModeSelect').classList.toggle('hidden', !piiOn);
    $('piiControls').classList.toggle('hidden', !piiOn);
    $('piiOffNote').classList.toggle('hidden', piiOn);
  }

  function enforceFreeControls() {
    if (state.isPro) return;
    $('optDedupEnable').checked = false;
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
    syncToolbarVisibility();
    updatePurposeNotice();
  }

  // ---- Purpose-First 1-Click Mode Selection ----
  function updatePurposeNotice() {
    const banner = $('purposeNoticeBanner');
    if (state.isPro) {
      banner.classList.add('hidden');
      return;
    }
    const active = getActiveFile();
    if (state.purpose === 'nayose' && active && active.isSample) {
      banner.textContent = t('purposeNoticeNayoseDemo');
      banner.classList.remove('hidden');
    } else if (state.purpose === 'ai' && active && active.isSample) {
      banner.textContent = t('purposeNoticeAiDemo');
      banner.classList.remove('hidden');
    } else if (state.purpose === 'ai') {
      banner.textContent = t('purposeNoticeAiFree');
      banner.classList.remove('hidden');
    } else if (state.purpose === 'nayose') {
      banner.textContent = t('purposeNoticeNayoseFree');
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  function highlightPrimaryExportForPurpose() {
    const utfBtn = $('exportUtf8BomBtn');
    const mdBtn = $('copyMarkdownBtn');
    if (state.purpose === 'ai') {
      mdBtn.classList.add('btn-primary');
      utfBtn.classList.remove('btn-primary');
    } else {
      utfBtn.classList.add('btn-primary');
      mdBtn.classList.remove('btn-primary');
    }
  }

  function selectPurpose(purpose, opts) {
    const options = opts || {};
    state.purpose = purpose;
    const cards = [
      ['fix', $('purposeCardFix')],
      ['ai', $('purposeCardAi')],
      ['nayose', $('purposeCardNayose')],
    ];
    for (const [id, el] of cards) {
      const isActive = id === purpose;
      el.classList.toggle('active', isActive);
      el.setAttribute('aria-checked', String(isActive));
    }

    if (purpose === 'fix') {
      applySettingsToForm({
        repairNfd: true,
        trimWhitespace: true,
        removeEmptyRows: true,
        normalizeFullWidthAlnum: false,
        dedupEnabled: false,
        piiEnabled: false,
        piiMode: 'mask',
      });
    } else if (purpose === 'ai') {
      applySettingsToForm({
        repairNfd: true,
        trimWhitespace: true,
        removeEmptyRows: true,
        normalizeFullWidthAlnum: false,
        dedupEnabled: false,
        piiEnabled: true,
        piiMode: state.isPro ? 'dummy' : 'mask',
        useHeaderHints: state.isPro,
        categories: {
          email: true,
          phone: true,
          card: true,
          secrets: true,
          invoice: state.isPro,
          money: state.isPro,
          postal: state.isPro,
          jpOrgName: state.isPro,
        },
      });
    } else if (purpose === 'nayose') {
      applySettingsToForm({
        repairNfd: true,
        trimWhitespace: true,
        removeEmptyRows: true,
        normalizeFullWidthAlnum: true,
        dedupEnabled: state.isPro,
        dedupMode: 'merge',
        piiEnabled: false,
      });
    }

    highlightPrimaryExportForPurpose();
    updatePurposeNotice();

    if (options.loadSample) {
      const sample = buildSampleFileItem();
      state.files = [sample];
      state.activeFileId = sample.id;
      // For Nayose sample demo, key on Company Code + Company Name columns (0, 1) so Row 2 cleanly merges into Row 1!
      state.dedupColumns = purpose === 'nayose' ? new Set([0, 1]) : new Set();
      renderFileQueue();
      renderSheetAndEncodingControls();
      setPreviewMode('diff');
      if (purpose === 'nayose' && !state.isPro) {
        showToast(t('nayoseDemoToast'), 4500);
      } else if (purpose === 'ai' && !state.isPro) {
        showToast(t('cloakDemoToast'), 4500);
      }
    }

    updatePurposeNotice();

    if (state.files.length > 0) {
      processAllFiles();
    } else {
      updateAdvancedSummaryBadge();
    }

    if (options.scroll && $('step2Section')) {
      $('step2Section').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  // ---- Sample Data (Localized Realistic Business CSV with macOS NFD & Leading Zeros) ----
  function buildSampleFileItem() {
    const isEn = state.locale === 'en';
    const sampleCsv = isEn
      ? [
          'VendorCode,Company,Contact,Email,Phone,Postal,Address,TaxID,Amount,Notes',
          '00101,Northwind Trading Co.,Alex Morgan,alex.morgan@northwind.example,(415) 555-0123,94107,100 Market St San Francisco,T1234567890123,"$12,500.00",ハ\u3099ックアッフ\u309a Q1 retainer',
          '00101,Northwind Trading Inc.,Alex Morgan,alex.morgan@northwind.example,(415) 555-0123,94107,,T1234567890123,"$12,500.00",Duplicate entry test',
          '00102,Apex Cloud LLC,Maya Chen,maya@apexcloud.example,(212) 555-0199,10001,350 Fifth Ave New York,T9876543210987,"$4,800.00",テ\u3099ータ migration support',
          '00103,Northwind Trading Co.,Sam Rivera,sam@northwind.example,(415) 555-0144,94107,100 Market St San Francisco,T1234567890123,"$3,200.00",Remove key sk-proj-abcd1234567890efghijkl',
          '',
          '00104,Summit Systems Corp.,Jordan Lee,jordan@summit.example,(312) 555-0188,60601,233 S Wacker Dr Chicago,T5555666677778,"$8,500.00",Leading-zero code test',
        ].join('\r\n')
      : [
          '取引先コード,取引先名,担当者,メールアドレス,電話番号,郵便番号,住所,インボイス番号,請求金額,備考',
          '00101,株式会社山田商事,田中太郎様,taro.tanaka@yamada-shoji.co.jp,090-1234-5678,012-3456,東京都千代田区丸の内1-1-1,T1234567890123,"¥1,250,000",ハ\u3099ックアッフ\u309a完了・定期請求',
          '00101,(株)山田商事,田中太郎様,taro.tanaka@yamada-shoji.co.jp,０９０－１２３４－５６７８,012-3456,,T1234567890123,"¥1,250,000",重複登録テスト',
          '00102,合同会社サクラテック,佐藤花子様,hanako@sakuratech.jp,03-5555-0199,150-0002,大阪府大阪市北区梅田2-4-9,T9876543210987,"480,000円",テ\u3099ータ移行支援費',
          '00103,㈱山田商事,鈴木一郎様,ichiro@yamada-shoji.co.jp,080-9876-5432,812-0012,福岡県福岡市博多区博多駅中央街1-1,T1234567890123,"¥320,000",APIキー sk-proj-abcd1234567890efghijkl 要削除',
          '',
          '00104,有限会社ミライ企画,高橋健太様,kenta@mirai-kikaku.co.jp,0120-123-456,460-0008,愛知県名古屋市中区栄3-5-1,T5555666677778,85万円,カ\u3099イト\u3099作成・先頭ゼロ社員番号テスト',
        ].join('\r\n');

    const bytes = Encoding.encodeUtf8(sampleCsv);
    const parsed = Csv.parseCsv(sampleCsv);
    return {
      id: `sample-${Date.now()}`,
      name: isEn ? 'sample_business_invoices_en.csv' : 'sample_japanese_invoices.csv',
      isSample: true,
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
      if (file.size > MAX_INPUT_FILE_BYTES) {
        showToast(t('errFileTooLarge', { name: file.name }), 5000);
        continue;
      }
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
        } catch (err) {
          const code = err && err.message ? String(err.message) : '';
          if (code === 'XLSX_ROW_LIMIT_EXCEEDED' || code === 'XLSX_COL_LIMIT_EXCEEDED' || code === 'XLSX_SHEET_TOO_LARGE') {
            showToast(t('errXlsxLimits', { name: file.name }), 5500);
          } else {
            showToast(t('errXlsxRead', { name: file.name }), 5000);
          }
        }
      } else if (isUnsupportedBinaryBytes(bytes, lower)) {
        showToast(t('errUnsupportedBinary', { name: file.name }), 5500);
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

    state.files = state.isPro ? [...state.files, ...loadedItems].slice(0, 50) : [loadedItems[0]];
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
    $('clearFilesBtn').classList.toggle('hidden', state.files.length === 0);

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

  // ---- Pipeline Settings ----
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
    $('dedupModeSelect').value = s.dedupMode || 'merge';
    $('optPiiEnable').checked = Boolean(s.piiEnabled);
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
    syncToolbarVisibility();
  }

  function updateAdvancedSummaryBadge() {
    const badge = $('advancedActiveSummary');
    if (!badge) return;
    const active = getActiveFile();
    const s = readCurrentSettings();
    const enabledCats = Object.values(s.categories).filter(Boolean).length;
    const parts = [];
    if (active) parts.push(active.detectedEncoding.toUpperCase());
    if (s.piiEnabled) parts.push(`PII ${enabledCats}/9`);
    if (s.dedupEnabled) parts.push(`Dedup:${s.dedupMode}`);
    if (s.formulaGuard) parts.push('FormulaGuard');
    badge.textContent = parts.join(' · ');
  }

  // ---- Lightweight Read-Only Pro Opportunity Diagnostics (for Free users) ----
  function computeProDiagnostics(grid, hasHeader) {
    const startRow = hasHeader ? 1 : 0;
    const limit = Math.min(grid.length, startRow + 300);
    const leadingZeroCols = new Set();
    let jpPiiCount = 0;

    // Check leading zeros & Japan business PII on sample window
    const jpCats = { email: false, phone: false, card: false, secrets: false, invoice: true, money: true, postal: true, jpOrgName: true, custom: false };
    const corpKeys = new Map();
    let dupCandidates = 0;

    for (let r = startRow; r < limit; r++) {
      const row = grid[r] || [];
      for (let c = 0; c < row.length; c++) {
        const val = String(row[c] || '').trim();
        if (!val) continue;
        if (/^0\d{2,}$/.test(val) || /^0\d{2,3}-\d{4}$/.test(val)) {
          leadingZeroCols.add(c);
        }
        const hits = Detector.findMatches(val, { categories: jpCats });
        jpPiiCount += hits.length;
      }
      // Simple fuzzy key check on first 2 non-empty cells for company dedup signal
      const candidateCell = row.find((cell) => /(?:株式会社|合同会社|有限会社|[(（]株[)）]|㈱)/i.test(String(cell || '')));
      if (candidateCell) {
        const key = Cleaner.buildFuzzyKey(candidateCell, { normalizeCorp: true, normalizeKana: true });
        if (key) {
          if (corpKeys.has(key)) dupCandidates++;
          else corpKeys.set(key, true);
        }
      }
    }

    return {
      leadingZeroCols: leadingZeroCols.size,
      jpPiiCount,
      dupCandidates,
    };
  }

  function renderProDiagnostics(diag) {
    const bar = $('proDiagnosticsBar');
    bar.textContent = '';
    if (state.isPro || !diag) {
      bar.classList.add('hidden');
      return;
    }

    const chips = [];
    if (diag.leadingZeroCols > 0) chips.push(t('diagLeadingZeros', { count: diag.leadingZeroCols }));
    if (diag.jpPiiCount > 0) chips.push(t('diagJpPii', { count: diag.jpPiiCount }));
    if (diag.dupCandidates > 0) chips.push(t('diagDupCandidates', { count: diag.dupCandidates }));

    if (chips.length === 0) {
      bar.classList.add('hidden');
      return;
    }

    for (const label of chips) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'diag-chip';
      btn.textContent = `★ ${label}`;
      btn.addEventListener('click', openLicenseModal);
      bar.appendChild(btn);
    }
    bar.classList.remove('hidden');
  }

  // ---- Core Processing Pipeline ----
  function processAllFiles() {
    state.processed.clear();
    const settings = readCurrentSettings();

    // Allow Free users to experience full Consistent Dummy + 1-Click Restore strictly on the built-in sample CSV
    const isCloakSampleDemo =
      !state.isPro &&
      state.purpose === 'ai' &&
      state.files.length > 0 &&
      state.files.every((f) => Boolean(f.isSample));

    const effectivePiiMode = isCloakSampleDemo ? 'dummy' : settings.piiMode;
    const effectivePiiCats = isCloakSampleDemo
      ? { email: true, phone: true, card: true, secrets: true, invoice: true, money: true, postal: true, jpOrgName: true, custom: false }
      : settings.categories;

    const pseudoSession = settings.piiEnabled || isCloakSampleDemo
      ? Pseudonymizer.createSession({
          locale: state.locale,
          mode: effectivePiiMode,
          categories: effectivePiiCats,
          customTerms: settings.customTerms,
        })
      : null;

    for (const file of state.files) {
      // Allow read-only interactive Nayose preview strictly on the built-in sample CSV for Free users
      const isNayoseDemo = !state.isPro && Boolean(file.isSample) && state.purpose === 'nayose';
      const cleanResult = Cleaner.cleanGrid(file.rawGrid, {
        hasHeader: settings.hasHeader,
        repairNfd: settings.repairNfd,
        trimWhitespace: settings.trimWhitespace,
        removeEmptyRows: settings.removeEmptyRows,
        normalizeFullWidthAlnum: settings.normalizeFullWidthAlnum,
        dedupEnabled: settings.dedupEnabled || isNayoseDemo,
        dedupMode: isNayoseDemo ? 'merge' : settings.dedupMode,
        normalizeCorp: settings.normalizeCorp,
        normalizeKana: settings.normalizeKana,
        dedupColumns: isNayoseDemo && settings.dedupColumns.length === 0 ? [0, 1] : settings.dedupColumns,
        locale: state.locale,
        maxDataRows: state.isPro ? Infinity : Config.FREE_LIMITS.MAX_DATA_ROWS,
      });

      let outputGrid = cleanResult.grid;
      let piiHits = 0;
      const cellDiffMap = new Map();

      if (cleanResult.cellBeforeMap) {
        for (const [key, beforeVal] of cleanResult.cellBeforeMap.entries()) {
          const [rStr, cStr] = key.split(':');
          const r = Number(rStr);
          const c = Number(cStr);
          const afterVal = (cleanResult.grid[r] && cleanResult.grid[r][c]) || '';
          const isNfd = /[\u3099\u309a]/.test(beforeVal);
          cellDiffMap.set(key, { before: beforeVal, after: afterVal, kind: 'clean', isNfd });
        }
      }

      if (pseudoSession) {
        const piiResult = pseudoSession.transformGrid(cleanResult.grid, {
          hasHeader: settings.hasHeader,
          useHeaderHints: settings.useHeaderHints || isCloakSampleDemo,
          categories: effectivePiiCats,
          customTerms: settings.customTerms,
        });
        outputGrid = piiResult.grid;
        piiHits = piiResult.totalHits;
        for (const item of piiResult.cellHits) {
          const key = `${item.row}:${item.col}`;
          const prevClean = cellDiffMap.get(key);
          const beforeVal = prevClean ? prevClean.before : (cleanResult.grid[item.row][item.col] || '');
          const afterVal = outputGrid[item.row][item.col] || '';
          cellDiffMap.set(key, {
            before: beforeVal,
            after: afterVal,
            kind: prevClean ? 'both' : 'pii',
            isNfd: Boolean(prevClean && prevClean.isNfd),
          });
        }
      }

      const diagnostics = !state.isPro ? computeProDiagnostics(cleanResult.grid, settings.hasHeader) : null;

    const isDemoNayose = !state.isPro && Boolean(file.isSample) && state.purpose === 'nayose';
      state.processed.set(file.id, {
        outputGrid,
        cleanStats: cleanResult.stats,
        piiHits,
        cellDiffMap,
        diagnostics,
        isNayoseDemo: isDemoNayose,
      });
    }

    if (pseudoSession && effectivePiiMode === 'dummy') {
      const vault = pseudoSession.exportVault();
      state.sessionVault = vault.entryCount > 0 ? Object.assign({}, vault, { isSampleDemo: isCloakSampleDemo }) : null;
    } else {
      state.sessionVault = null;
    }

    updateBreadcrumbs();
    updateAdvancedSummaryBadge();
    renderDedupColumnPills();
    renderActiveFilePreview();
    updateVaultStatusUI();
  }

  function updateBreadcrumbs() {
    const hasFiles = state.files.length > 0;
    $('crumbStep1').classList.toggle('is-active', !hasFiles);
    $('crumbStep2').classList.toggle('is-active', hasFiles);
    $('crumbStep3').classList.toggle('is-active', hasFiles);
  }

  function setPreviewMode(mode) {
    state.previewMode = mode;
    $('viewDiffBtn').classList.toggle('active', mode === 'diff');
    $('viewAfterBtn').classList.toggle('active', mode === 'after');
    $('viewBeforeBtn').classList.toggle('active', mode === 'before');
    renderActiveFilePreview();
  }

  // ---- Safe Preview Table Rendering (Zero innerHTML, Inline Before->After Diff Chips) ----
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
      renderProDiagnostics(null);
      freeBanner.classList.add('hidden');
      previewCapNote.classList.add('hidden');

      tableContainer.textContent = '';
      const emptyDiv = document.createElement('div');
      emptyDiv.className = 'empty-state';
      const titleEl = document.createElement('div');
      titleEl.className = 'empty-state-title';
      titleEl.textContent = t('previewEmptyTitle');
      const subEl = document.createElement('div');
      subEl.className = 'empty-state-sub';
      subEl.textContent = t('previewEmptySub');
      const ctaBtn = document.createElement('button');
      ctaBtn.type = 'button';
      ctaBtn.className = 'btn btn-primary';
      ctaBtn.textContent = t('heroCtaSample');
      ctaBtn.addEventListener('click', () => selectPurpose(state.purpose, { loadSample: true, scroll: false }));
      emptyDiv.appendChild(titleEl);
      emptyDiv.appendChild(subEl);
      emptyDiv.appendChild(ctaBtn);
      tableContainer.appendChild(emptyDiv);
      return;
    }

    const res = state.processed.get(active.id);
    const grid = state.previewMode === 'before' ? active.rawGrid : res.outputGrid;
    const stats = res.cleanStats;

    $('statEncoding').textContent = active.detectedEncoding.toUpperCase();
    $('statRows').textContent = String(stats.outputRows);
    $('statNfd').textContent = String(stats.nfdRepaired);
    $('statDedup').textContent = String(stats.duplicatesFound);
    $('statPii').textContent = String(res.piiHits);

    renderProDiagnostics(res.diagnostics);

    if (stats.truncatedByFreeLimit) {
      freeBanner.textContent = t('freeRowLimitBanner', { total: stats.totalRowsBeforeLimit });
      freeBanner.classList.remove('hidden');
    } else {
      freeBanner.classList.add('hidden');
    }

    const hasHeader = $('optHasHeader').checked;
    const highlight = $('optHighlightDiff').checked;
    const changedOnly = $('optChangedRowsOnly').checked && state.previewMode !== 'before';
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
      if (changedOnly) {
        let rowHasDiff = false;
        for (let c = 0; c < row.length; c++) {
          if (res.cellDiffMap.has(`${r}:${c}`)) {
            rowHasDiff = true;
            break;
          }
        }
        if (!rowHasDiff) continue;
      }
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
        const diff = state.previewMode !== 'before' ? res.cellDiffMap.get(`${r}:${c}`) : null;

        if (diff && state.previewMode === 'diff') {
          td.classList.add(diff.kind === 'clean' ? 'cell-repaired' : 'cell-changed');
          const wrap = document.createElement('span');
          wrap.className = 'cell-diff-wrap';

          if (diff.isNfd) {
            const badge = document.createElement('span');
            badge.className = 'diff-micro-tag';
            badge.textContent = t('nfdBadge');
            wrap.appendChild(badge);
          }

          if (diff.before) {
            const beforeSpan = document.createElement('span');
            beforeSpan.className = 'diff-before';
            const displayBefore = diff.isNfd ? visualizeNfdMarks(diff.before) : diff.before;
            beforeSpan.textContent = displayBefore.length > 28 ? displayBefore.slice(0, 26) + '…' : displayBefore;
            wrap.appendChild(beforeSpan);

            const arrowSpan = document.createElement('span');
            arrowSpan.className = 'diff-arrow';
            arrowSpan.textContent = '→';
            wrap.appendChild(arrowSpan);
          }

          const afterSpan = document.createElement('span');
          afterSpan.className = 'diff-after';
          afterSpan.textContent = val;
          wrap.appendChild(afterSpan);

          td.title = `${diff.before || '(blank)'} → ${val}`;
          td.appendChild(wrap);
        } else {
          td.textContent = val;
          td.title = val;
          if (highlight && diff) {
            td.classList.add(diff.kind === 'clean' ? 'cell-repaired' : 'cell-changed');
          }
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
    if (res.isNayoseDemo && !requireProOrPrompt()) return;
    const csvStr = Csv.stringifyCsv(res.outputGrid, { formulaGuard: $('optFormulaGuard').checked });
    triggerDownload(Encoding.encodeUtf8Bom(csvStr), `${baseNameWithoutExt(active.name)}_clean_utf8.csv`, 'text/csv;charset=utf-8');
  }

  async function handleCopyMarkdown() {
    const active = getActiveFile();
    if (!active) return;
    const res = state.processed.get(active.id);
    if (!res) return;
    if (res.isNayoseDemo && !requireProOrPrompt()) return;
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
    if (res.isNayoseDemo && !requireProOrPrompt()) return;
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
    const csvStr = Csv.stringifyCsv(res.outputGrid, { formulaGuard: $('optFormulaGuard').checked });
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
      const safeStem = sanitizeArchiveSegment(baseNameWithoutExt(f.name), `file_${idx + 1}`);
      const base = `${String(idx + 1).padStart(2, '0')}_${safeStem}`;
      const csvBytes = Encoding.encodeUtf8Bom(Csv.stringifyCsv(res.outputGrid, { formulaGuard }));
      const xlsxBytes = XlsxWriter.buildTableXlsx(
        [{ name: baseNameWithoutExt(f.name), grid: res.outputGrid }],
        { hasHeader, formulaGuard }
      );
      entries.push({ name: `csv_utf8_bom/${base}.csv`, data: csvBytes });
      entries.push({ name: `xlsx_zero_safe/${base}.xlsx`, data: xlsxBytes });
    });

    if (entries.length === 0) return;
    triggerDownload(XlsxWriter.buildZip(entries), `cellcloak_batch_${todayStamp()}.zip`, 'application/zip');
  }

  function handleDownloadVault() {
    if (!requireProOrPrompt()) return;
    if (!state.sessionVault) return;
    triggerDownload(
      Encoding.encodeUtf8(JSON.stringify(state.sessionVault, null, 2)),
      `cellcloak-mapping-${todayStamp()}.json`,
      'application/json;charset=utf-8'
    );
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
    $('deleteRecipeBtn').classList.toggle('hidden', !$('recipeSelect').value.startsWith('custom-'));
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

  // ---- Reversible Restore Studio ----
  function getActiveVault() {
    return state.importedVault || state.sessionVault || null;
  }

  function renderMappingChips(vault, isDemo) {
    const strip = $('vaultMappingPreview');
    strip.textContent = '';
    if (!vault || !Array.isArray(vault.entries) || vault.entries.length === 0) {
      strip.classList.add('hidden');
      return;
    }
    if (isDemo) {
      const demoTag = document.createElement('span');
      demoTag.className = 'pro-tag';
      demoTag.textContent = 'DEMO';
      strip.appendChild(demoTag);
    }
    for (const item of vault.entries.slice(0, 8)) {
      const chip = document.createElement('span');
      chip.className = 'mapping-chip';
      chip.textContent = `${item.token} ↔ ${item.original}`;
      strip.appendChild(chip);
    }
    strip.classList.remove('hidden');
  }

  function updateVaultStatusUI() {
    const el = $('vaultStatusText');
    const vault = getActiveVault();
    if (vault && Array.isArray(vault.entries) && vault.entries.length > 0) {
      state.isRestoreDemo = Boolean(vault.isSampleDemo);
      el.textContent = vault.isSampleDemo
        ? t('vaultStatusDemo')
        : t('vaultStatusActive', { count: vault.entries.length });
      renderMappingChips(vault, Boolean(vault.isSampleDemo));
    } else if (state.isRestoreDemo) {
      el.textContent = t('vaultStatusDemo');
      renderMappingChips(getDemoRestoreVault(), true);
    } else {
      el.textContent = t('vaultStatusEmpty');
      renderMappingChips(null, false);
    }
  }

  function handleTryRestoreSample() {
    const activeVault = getActiveVault();
    const vaultToUse = activeVault || getDemoRestoreVault();
    const isDemo = !state.isPro || Boolean(vaultToUse.isSampleDemo);

    const sampleAiText = state.locale === 'ja'
      ? '【AI分析サマリー】\n今月の主要請求先である 会社_001（担当: 人物_001さん / 連絡先: user_001@example.invalid）への請求金額は [金額_001] です。\n適格請求書発行事業者番号 T0000000000001 の登録も確認済みのため、このまま経理承認へ進めて問題ありません。'
      : '[AI Analysis Summary]\nPrimary vendor Company_001 (Contact: Person_001 / user_001@example.invalid) has an open invoice of [AMOUNT_001].\nTax ID T0000000000001 is verified and ready for accounting approval.';

    $('restoreInput').value = sampleAiText;
    const res = Pseudonymizer.restoreText(sampleAiText, vaultToUse);
    $('restoreOutput').value = res.text;
    $('copyRestoredBtn').disabled = !res.text;
    $('downloadRestoredTxtBtn').disabled = !res.text;

    state.isRestoreDemo = isDemo;
    updateVaultStatusUI();
    showToast(
      isDemo
        ? t('demoRestoredToast', { count: res.restoredCount })
        : t('restoredToast', { count: res.restoredCount }),
      4200
    );
  }

  async function handleVaultFileSelected(file) {
    if (!file) return;
    if (!requireProOrPrompt()) return;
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
      state.isRestoreDemo = false;
      updateVaultStatusUI();
      showToast(t('vaultLoadedToast', { count: check.entries.length }));
    } catch (_e) {
      showToast(t('errVaultInvalid'));
    }
  }

  function handleRunRestoreText() {
    const vault = getActiveVault();
    const isSampleVault = Boolean(vault && vault.isSampleDemo);
    if (!isSampleVault && !requireProOrPrompt()) return;
    if (!vault) {
      showToast(t('vaultStatusEmpty'));
      return;
    }
    const res = Pseudonymizer.restoreText($('restoreInput').value, vault);
    $('restoreOutput').value = res.text;
    $('copyRestoredBtn').disabled = !res.text;
    $('downloadRestoredTxtBtn').disabled = !res.text;
    showToast(
      isSampleVault
        ? t('demoRestoredToast', { count: res.restoredCount })
        : t('restoredToast', { count: res.restoredCount })
    );
  }

  async function handleRestoreFile(file) {
    if (!file) return;
    if (!requireProOrPrompt()) return;
    const vault = getActiveVault();
    if (!vault) {
      showToast(t('vaultStatusEmpty'));
      return;
    }
    if (file.size > MAX_INPUT_FILE_BYTES) {
      showToast(t('errFileTooLarge', { name: file.name }), 5000);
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
          `${sanitizeArchiveSegment(baseNameWithoutExt(file.name), 'cellcloak')}_restored.xlsx`,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        showToast(t('restoredToast', { count: totalRestored }));
      } else if (isUnsupportedBinaryBytes(bytes, lower)) {
        showToast(t('errUnsupportedBinary', { name: file.name }), 5500);
      } else {
        const decoded = Encoding.detectAndDecode(bytes, 'auto');
        const parsed = Csv.parseCsv(decoded.text);
        const rr = Pseudonymizer.restoreGrid(parsed.grid, vault);
        const csvOut = Csv.stringifyCsv(rr.grid, { formulaGuard });
        triggerDownload(
          Encoding.encodeUtf8Bom(csvOut),
          `${sanitizeArchiveSegment(baseNameWithoutExt(file.name), 'cellcloak')}_restored.csv`,
          'text/csv;charset=utf-8'
        );
        showToast(t('restoredToast', { count: rr.restoredCount }));
      }
    } catch (err) {
      const lower = file.name.toLowerCase();
      const code = err && err.message ? String(err.message) : '';
      if (code === 'XLSX_ROW_LIMIT_EXCEEDED' || code === 'XLSX_COL_LIMIT_EXCEEDED' || code === 'XLSX_SHEET_TOO_LARGE') {
        showToast(t('errXlsxLimits', { name: file.name }), 5500);
      } else if (lower.endsWith('.xlsx')) {
        showToast(t('errXlsxRead', { name: file.name }), 5000);
      } else {
        showToast(t('errFileRead', { name: file.name }), 5000);
      }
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
    $('step3ExportTabBtn').classList.toggle('active', isClean);
    $('step3RestoreTabBtn').classList.toggle('active', !isClean);
    $('cleanWorkspace').classList.toggle('hidden', !isClean);
    $('restoreWorkspace').classList.toggle('hidden', isClean);
    if (!isClean) updateVaultStatusUI();
  }

  // ---- Event Wiring ----
  function bindEvents() {
    $('langJaBtn').addEventListener('click', () => setLocale('ja'));
    $('langEnBtn').addEventListener('click', () => setLocale('en'));

    // Hero interactive triggers
    $('heroSampleBtn').addEventListener('click', () => selectPurpose('ai', { loadSample: true, scroll: true }));
    $('heroUploadBtn').addEventListener('click', () => $('fileInput').click());
    $('heroRowFix').addEventListener('click', () => selectPurpose('fix', { loadSample: true, scroll: true }));
    $('heroRowZero').addEventListener('click', () => selectPurpose('fix', { loadSample: true, scroll: true }));
    $('heroRowNayose').addEventListener('click', () => selectPurpose('nayose', { loadSample: true, scroll: true }));
    $('heroRowCloak').addEventListener('click', () => selectPurpose('ai', { loadSample: true, scroll: true }));

    // Purpose cards & inline sample buttons
    const wirePurposeCard = (cardId, sampleBtnId, purpose) => {
      const card = $(cardId);
      card.addEventListener('click', (e) => {
        if (e.target && e.target.closest('button')) return;
        selectPurpose(purpose, { loadSample: false, scroll: false });
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectPurpose(purpose, { loadSample: false, scroll: false });
        }
      });
      $(sampleBtnId).addEventListener('click', (e) => {
        e.stopPropagation();
        selectPurpose(purpose, { loadSample: true, scroll: true });
      });
    };
    wirePurposeCard('purposeCardFix', 'trySampleFixBtn', 'fix');
    wirePurposeCard('purposeCardAi', 'trySampleAiBtn', 'ai');
    wirePurposeCard('purposeCardNayose', 'trySampleNayoseBtn', 'nayose');

    // Tabs
    $('tabCleanBtn').addEventListener('click', () => switchTab('clean'));
    $('tabRestoreBtn').addEventListener('click', () => switchTab('restore'));
    $('step3ExportTabBtn').addEventListener('click', () => switchTab('clean'));
    $('step3RestoreTabBtn').addEventListener('click', () => switchTab('restore'));
    $('goRestoreBtn').addEventListener('click', () => switchTab('restore'));
    $('backToCleanBtn').addEventListener('click', () => switchTab('clean'));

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

    // Global Escape closes modals
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeLicenseModal();
        $('pasteModal').classList.add('hidden');
      }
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
      selectPurpose(state.purpose, { loadSample: true, scroll: true });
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
      updateBreadcrumbs();
      renderFileQueue();
      renderSheetAndEncodingControls();
      renderActiveFilePreview();
      updateVaultStatusUI();
    });

    // Encoding & sheet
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

    // Cleaning controls
    ['optRepairNfd', 'optTrim', 'optRemoveEmpty', 'optHalfWidth', 'optFormulaGuard', 'optHasHeader'].forEach((id) => {
      $(id).addEventListener('change', () => processAllFiles());
    });

    // Dedup (Pro)
    $('optDedupEnable').addEventListener('change', (e) => {
      if (e.target.checked && !requireProOrPrompt()) {
        e.target.checked = false;
        return;
      }
      syncToolbarVisibility();
      processAllFiles();
    });
    ['dedupModeSelect', 'optNormCorp', 'optNormKana'].forEach((id) => {
      $(id).addEventListener('change', () => processAllFiles());
    });

    // PII controls
    $('optPiiEnable').addEventListener('change', () => {
      syncToolbarVisibility();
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
    $('viewDiffBtn').addEventListener('click', () => setPreviewMode('diff'));
    $('viewAfterBtn').addEventListener('click', () => setPreviewMode('after'));
    $('viewBeforeBtn').addEventListener('click', () => setPreviewMode('before'));
    $('optHighlightDiff').addEventListener('change', renderActiveFilePreview);
    $('optChangedRowsOnly').addEventListener('change', renderActiveFilePreview);
    $('searchInput').addEventListener('input', renderActiveFilePreview);

    // Exports
    $('exportUtf8BomBtn').addEventListener('click', handleExportUtf8Bom);
    $('copyMarkdownBtn').addEventListener('click', handleCopyMarkdown);
    $('copyTsvBtn').addEventListener('click', handleCopyTsv);
    $('exportXlsxBtn').addEventListener('click', handleExportXlsx);
    $('exportCp932Btn').addEventListener('click', handleExportCp932);
    $('exportZipBtn').addEventListener('click', handleExportZip);
    $('downloadVaultBtn').addEventListener('click', handleDownloadVault);

    // Restore studio
    $('tryRestoreSampleBtn').addEventListener('click', handleTryRestoreSample);
    $('loadVaultFileBtn').addEventListener('click', () => {
      if (!requireProOrPrompt()) return;
      $('vaultFileInput').click();
    });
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
      triggerDownload(Encoding.encodeUtf8(txt), `cellcloak_restored_${todayStamp()}.txt`, 'text/plain;charset=utf-8');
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
    syncToolbarVisibility();
    highlightPrimaryExportForPurpose();
    applyLocale();
    updateBreadcrumbs();

    if (initial.active || initial.needsRevalidation) {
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
