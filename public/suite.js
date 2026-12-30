/**
 * Take Software Studio Hub Page Bilingual Controller (JA / EN)
 * Shares localStorage key `cellcloak_locale` with CellCloak main app.
 * Strict CSP safe: zero inline scripts, zero innerHTML, zero external requests.
 */
(function (root) {
  'use strict';

  const MESSAGES = {
    ja: {
      pageTitle: 'Take — 100% ローカル実務＆AIツール群（CellCloak / RedacTab / GuideClean）',
      skipToMain: 'メインコンテンツへ移動',
      navProducts: '製品一覧',
      navArchitecture: '設計原則',
      navOpenCellCloak: 'CellCloak を開く',
      heroLine1: '機密を、外に出さない。',
      heroLine2: '日本の実務と生成AIのための、完全ローカル道具群。',
      heroThesis: 'CSV修復・名寄せから画面マスキング、手順書エビデンス自動生成まで。個人開発スタジオ Take の全製品は、業務データを外部サーバーへ一切送信せず、あなたのブラウザ内メモリだけで処理を完結させます。',
      heroCtaPrimary: 'CellCloak を無料で開く（ログイン不要）',
      heroCtaSecondary: '全3製品を見る',
      heroNote: '登録不要 · 0バイト送信 · 外部Cookieゼロ',
      proof1Title: '外部アップロードゼロ',
      proof1Sub: '全処理がブラウザ内メモリ完結',
      proof2Title: 'CSP による通信遮断',
      proof2Sub: 'DevTools で送信ゼロを検証可能',
      proof3Title: 'GA4・広告Cookie排除',
      proof3Sub: '外部CDN・外部フォントも不使用',
      proof4Title: '日本実務ネイティブ',
      proof4Sub: 'CP932・Mac濁点・先頭ゼロ・T+13桁',
      secProductsHeading: 'ローカル完結プロダクト一覧',
      sel1Q: 'CSV / Excel の文字化け修復・名寄せ・AI匿名化なら',
      sel2Q: 'Zoom画面共有・デモ録画・1枚スクショの即ぼかしなら',
      sel3Q: 'クリック操作から手順書＆Excel証跡を自動作成するなら',
      statusLive: '今すぐ利用可能',
      ccTagline: 'CSV・Excel文字化け修復、名寄せ、先頭ゼロ死守 ＆ 生成AI向け可逆ダミー置換',
      ccB1: 'Shift-JIS / EUC-JP / Mac濁点（NFD→NFC）を自動修復',
      ccB2: '先頭ゼロ保持のネイティブ .xlsx ＆ CP932 出力',
      ccB3: '株式会社/(株)/㈱のあいまい名寄せ・重複統合',
      ccB4: '社名・金額・T番号を一貫ダミー化 → AI回答を1クリック復元',
      ccCta: 'CellCloak を無料で開く（ログイン不要）',
      mcTagline: 'ブラウザ画面上の個人情報・機密データをローカルで即座に自動マスキング',
      mcB1: '画面共有・スクショ・録画前の機密情報をワンクリック保護',
      mcB2: 'メール・電話・金額・インボイス番号・社名等を端末内検出',
      mcB3: '外部サーバー送信ゼロ・オフライン環境でも動作',
      mcBenefit: 'ライブ画面共有・録画・1枚スクショ前の機密マスクをワンクリック自動化',
      mcCta: 'RedacTab を Chrome ウェブストアで見る',
      mcLpCta: 'ライブデモ・料金ページを見る',
      gcTagline: 'クリック操作から手順書＆テストエビデンスを自動記録・機密ぼかし＆Excel出力',
      gcB1: '画面遷移と操作ステップを自動でキャプチャ＆注釈付与',
      gcB2: '日本実務の機密情報をローカル検出してぼかし処理',
      gcB3: '印刷崩れしにくいネイティブ .xlsx エビデンスをゼロ依存生成',
      gcBenefit: 'クリック操作からぼかし済み .xlsx 手順書を自動生成',
      gcCta: 'GuideClean を Chrome ウェブストアで見る',
      gcLpCta: '機能詳細・料金ページを見る',
      archHeading: '3 製品に共通する設計原則',
      p1Title: '物理的な送信ゼロ設計',
      p1BodyA: '業務ファイル・画面データ・復元対応表はすべてブラウザ内メモリで完結。CellCloak では CSP ',
      p1BodyB: ' により外部通信自体を技術的に遮断しています。',
      p2Title: '外部ライブラリ＆トラッカー排除',
      p2Body: 'GA4・広告 Cookie・不要な外部 CDN を使わず、サプライチェーン攻撃リスクとページ読込の重さを根本から抑えています。',
      p3Title: '日本の実務現場ファースト',
      p3Body: 'Shift-JIS (CP932)、Mac 濁点分離、先頭ゼロ落ち、インボイス T+13 桁、株式会社/(株)/㈱ 表記揺れなど、日本の現場で毎日起きる課題に焦点を絞っています。',
      ctaHeading: '最新の開発ログ・公開案内・機能要望は X (@Takeappproject) へ',
      ctaSub: '個人開発スタジオ Take のアップデート速報や、実務で困っている CSV / Excel の改善リクエストを受け付けています。',
      ctaLaunch: 'CellCloak を無料で起動',
      ctaFollowX: 'X (@Takeappproject) を見る',
      footerSecuritySheet: '情シス向けセキュリティ仕様書',
      footerPrivacy: 'プライバシーポリシー',
      footerTerms: '利用規約',
      footerTokushoho: '特定商取引法に基づく表記',
    },
    en: {
      pageTitle: 'Take — 100% Local Office & AI Tools (CellCloak / RedacTab / GuideClean)',
      skipToMain: 'Skip to main content',
      navProducts: 'Products',
      navArchitecture: 'Architecture',
      navOpenCellCloak: 'Open CellCloak',
      heroLine1: 'Keep Secrets Off the Cloud.',
      heroLine2: '100% Local-First Tools for Japanese Office & AI Workflows.',
      heroThesis: 'From CSV mojibake repair and fuzzy deduplication to screen redaction and automated Excel evidence guides — every tool by Take runs strictly inside your browser memory with zero server uploads.',
      heroCtaPrimary: 'Launch CellCloak Free (No Login)',
      heroCtaSecondary: 'Explore All 3 Tools',
      heroNote: 'No Login · 0 Bytes Uploaded · Zero Tracking Cookies',
      proof1Title: 'Zero File Uploads',
      proof1Sub: '100% in-browser memory processing',
      proof2Title: 'Strict CSP Isolation',
      proof2Sub: 'Verifiable 0-byte network tab in DevTools',
      proof3Title: 'Zero GA4 or Cookies',
      proof3Sub: 'No external CDNs, ads, or web fonts',
      proof4Title: 'Japan Business Native',
      proof4Sub: 'CP932 · macOS NFD · Leading Zeros · Tax T+13',
      secProductsHeading: 'Local-First Product Suite',
      sel1Q: 'CSV/Excel repair, deduplication & reversible AI cloak',
      sel2Q: 'Live screen-sharing, demo video & 1-shot blur',
      sel3Q: 'Multi-step SOP guides & native Excel (.xlsx) evidence',
      statusLive: 'Live Now',
      ccTagline: 'CSV/Excel Mojibake Repair, Fuzzy Deduplication, Zero-Safe .xlsx & Reversible AI Cloak',
      ccB1: 'Auto-repair Shift-JIS, EUC-JP & macOS NFD dakuten',
      ccB2: 'Leading-zero-safe native .xlsx & CP932 CSV export',
      ccB3: 'Fuzzy deduplication normalizing 株式会社/(株)/Inc. variations',
      ccB4: 'Consistent dummy tokens for AI + 1-click local restore',
      ccCta: 'Launch CellCloak Free (No Login)',
      mcTagline: 'Instant on-device browser PII masking before screen sharing or recording',
      mcB1: '1-click redaction of sensitive DOM fields during demos & captures',
      mcB2: 'Detects emails, phones, amounts, JP tax IDs & org names locally',
      mcB3: 'Zero server uploads — works cleanly offline',
      mcBenefit: '1-click local redaction before live screen sharing, demos, or 1-shot captures',
      mcCta: 'Open RedacTab on Chrome Web Store',
      mcLpCta: 'View Live Demo & Pricing',
      gcTagline: 'Auto-capture step guides & redacted native .xlsx test evidence from clicks',
      gcB1: 'Records click steps with crisp numbered annotations automatically',
      gcB2: 'Blurs Japanese business PII locally before exporting',
      gcB3: 'Zero-dependency native .xlsx evidence sheets that never break A4 print',
      gcBenefit: 'Auto-capture redacted .xlsx step guides directly from clicks',
      gcCta: 'Open GuideClean on Chrome Web Store',
      gcLpCta: 'View Features & Pricing',
      archHeading: 'Shared Engineering Principles Across All 3 Tools',
      p1Title: 'Physically Zero-Upload by Design',
      p1BodyA: 'Files, captures, and reversible mapping tables stay strictly in browser memory. CellCloak enforces CSP ',
      p1BodyB: ' to block external connections at the browser level.',
      p2Title: 'Zero Trackers & Minimal Supply Chain',
      p2Body: 'No Google Analytics, no ad cookies, and no external CDN scripts — keeping attack surface tiny and page loads instantaneous.',
      p3Title: 'Built for Real Japanese Office Friction',
      p3Body: 'Purpose-built for CP932 (Shift-JIS), macOS NFD dakuten, leading-zero preservation, T+13 invoice IDs, and corporate suffix deduplication.',
      ctaHeading: 'Follow Build Logs, Releases & Feature Requests on X (@Takeappproject)',
      ctaSub: 'Track product updates from Take and share real-world CSV/Excel edge cases you want solved next.',
      ctaLaunch: 'Launch CellCloak Free',
      ctaFollowX: 'Follow @Takeappproject',
      footerSecuritySheet: 'IT Security Spec (PDF)',
      footerPrivacy: 'Privacy Policy',
      footerTerms: 'Terms of Service',
      footerTokushoho: 'Commercial Transactions Act (JP)',
    },
  };

  function detectLocale() {
    try {
      if (typeof location !== 'undefined' && location.search) {
        const param = new URLSearchParams(location.search).get('lang');
        if (param === 'ja' || param === 'en') return param;
      }
    } catch (_e) {}
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('cellcloak_locale') : null;
      if (saved === 'ja' || saved === 'en') return saved;
    } catch (_e) {}
    // Default to 'ja' matching static HTML lang="ja" so US-locale crawlers preserve Japanese SEO content.
    return 'ja';
  }

  function applyLocale(locale) {
    const lang = locale === 'en' ? 'en' : 'ja';
    const dict = MESSAGES[lang] || MESSAGES.ja;
    if (typeof document === 'undefined') return;

    document.documentElement.lang = lang;
    if (dict.pageTitle) document.title = dict.pageTitle;

    const jaBtn = document.getElementById('suiteLangJaBtn');
    const enBtn = document.getElementById('suiteLangEnBtn');
    if (jaBtn) {
      jaBtn.classList.toggle('active', lang === 'ja');
      jaBtn.setAttribute('aria-pressed', String(lang === 'ja'));
    }
    if (enBtn) {
      enBtn.classList.toggle('active', lang === 'en');
      enBtn.setAttribute('aria-pressed', String(lang === 'en'));
    }

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key && dict[key] !== undefined) {
        el.textContent = dict[key];
      }
    });

    // Preserve active locale across takeappproject.com -> cellcloak.takeappproject.com
    document.querySelectorAll('a[href^="https://cellcloak.takeappproject.com/"]').forEach((a) => {
      try {
        const u = new URL(a.href);
        if (u.pathname === '/' || u.pathname === '') {
          if (lang === 'en') u.searchParams.set('lang', 'en');
          else u.searchParams.delete('lang');
          a.href = u.toString();
        }
      } catch (_e) {}
    });
  }

  function init() {
    if (typeof document === 'undefined') return;
    const initial = detectLocale();
    applyLocale(initial);

    const jaBtn = document.getElementById('suiteLangJaBtn');
    const enBtn = document.getElementById('suiteLangEnBtn');
    if (jaBtn) {
      jaBtn.addEventListener('click', () => {
        try { localStorage.setItem('cellcloak_locale', 'ja'); } catch (_e) {}
        applyLocale('ja');
      });
    }
    if (enBtn) {
      enBtn.addEventListener('click', () => {
        try { localStorage.setItem('cellcloak_locale', 'en'); } catch (_e) {}
        applyLocale('en');
      });
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MESSAGES, detectLocale };
  } else {
    root.TakeSuiteI18n = { MESSAGES, detectLocale, applyLocale };
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
