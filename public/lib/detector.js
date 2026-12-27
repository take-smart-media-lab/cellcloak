/**
 * CellCloak Sensitive Data Detection Engine (100% On-Device)
 *
 * Adapted & enhanced from proven Japanese/global business PII detection engine.
 * - Free categories: email, phone, card (Luhn-validated), secrets (API keys/JWT)
 * - Pro categories: invoice (T+13 digits, 法人番号, マイナンバー), postal (〒 & JP 47 prefectures),
 *   money (¥/円/万円/億円/$/€/£), jpOrgName (株式会社/合同会社/(株)/㈱/〇〇様), custom terms,
 *   and optional column-header hint detection for spreadsheet workflows.
 */
(function (root) {
  'use strict';

  const FREE_CATEGORIES = ['email', 'phone', 'card', 'secrets'];
  const PRO_CATEGORIES = ['invoice', 'postal', 'money', 'jpOrgName', 'custom'];

  function normalizeFullWidth(str) {
    // Strictly 1:1 character replacement so regex indices match the original string
    return str
      .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/[－―‐−–—]/g, '-')
      .replace(/＠/g, '@')
      .replace(/．/g, '.')
      .replace(/，/g, ',')
      .replace(/＋/g, '+')
      .replace(/（/g, '(')
      .replace(/）/g, ')');
  }

  function passesLuhn(raw) {
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) return false;
    let sum = 0;
    let dbl = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let n = parseInt(digits[i], 10);
      if (dbl) {
        n *= 2;
        if (n > 9) n -= 9;
      }
      sum += n;
      dbl = !dbl;
    }
    return sum % 10 === 0;
  }

  const HONORIFIC_BLOCKLIST = new Set([
    '皆様', 'お客様', 'お客さま', '担当者様', 'ご担当者様', '管理者様',
    '会員様', '利用者様', 'ユーザー様', '購入者様', '出品者様', '関係者様',
    '神様', '王様', '仕様', '同様', '多様', '模様', '様式', '様子', '様々', '様態', '様相',
  ]);

  const JP_PREFECTURES =
    '(?:北海道|青森県|岩手県|宮城県|秋田県|山形県|福島県|茨城県|栃木県|群馬県|埼玉県|千葉県|東京都|神奈川県|新潟県|富山県|石川県|福井県|山梨県|長野県|岐阜県|静岡県|愛知県|三重県|滋賀県|京都府|大阪府|兵庫県|奈良県|和歌山県|鳥取県|島根県|岡山県|広島県|山口県|徳島県|香川県|愛媛県|高知県|福岡県|佐賀県|長崎県|熊本県|大分県|宮崎県|鹿児島県|沖縄県)';

  const JP_CORP_DESIGNATORS_SOURCE =
    '(?:株式会社|合同会社|有限会社|合資会社|合名会社|一般社団法人|一般財団法人|公益社団法人|公益財団法人|特定非営利活動法人|医療法人社団|医療法人|学校法人|社会福祉法人|[(（]株[)）]|㈱|[(（]有[)）]|㈲|[(（]同[)）])';

  const DETECTORS = [
    {
      category: 'secrets',
      priority: 100,
      patterns: [
        /\b(?:sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}|rk_live_[A-Za-z0-9]{16,}|pk_live_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{30,}|gho_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z\-_]{35}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z\-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
      ],
    },
    {
      category: 'email',
      priority: 95,
      patterns: [/\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b/g],
    },
    {
      category: 'invoice',
      priority: 92,
      patterns: [
        /\b[Tt]\d{13}\b/g,
        /(?:法人番号|マイナンバー|個人番号)[\s:：#]*\d{4}[-\s]?\d{4}[-\s]?\d{4,5}\b/g,
      ],
    },
    {
      category: 'card',
      priority: 90,
      patterns: [/(?<![A-Za-z0-9])\d(?:[ -]?\d){12,18}(?![A-Za-z0-9])/g],
      validate: (matchText) => {
        const clean = matchText.trim();
        if (!/^\d{4}(?:[ -]\d{4}){2,3}(?:[ -]\d{1,4})?$|^\d{13,19}$/.test(clean)) return false;
        const digits = clean.replace(/\D/g, '');
        // Require recognized payment card IIN/BIN prefix (Visa, MC, Amex, JCB, Diners, Discover, UnionPay)
        // so 13-digit invoice/JAN/corporate IDs never false-positive as credit cards
        const validPrefix =
          /^4\d{12}(?:\d{3})?(?:\d{3})?$/.test(digits) ||
          /^5[1-5]\d{14}$/.test(digits) ||
          /^2(?:22[1-9]|2[3-9]\d|[3-6]\d{2}|7[01]\d|720)\d{12}$/.test(digits) ||
          /^3[47]\d{13}$/.test(digits) ||
          /^3(?:0[0-5]|[68]\d)\d{11,13}$/.test(digits) ||
          /^35(?:2[89]|[3-8]\d)\d{12}$/.test(digits) ||
          /^6(?:011|5\d{2}|4[4-9]\d)\d{12}$/.test(digits) ||
          /^62\d{14,17}$/.test(digits);
        if (!validPrefix) return false;
        return passesLuhn(clean);
      },
    },
    {
      category: 'phone',
      priority: 85,
      patterns: [
        /(?<![A-Za-z0-9])(?:0[5789]0[-\sー]?\d{4}[-\sー]?\d{4}|0800[-\sー]?\d{3}[-\sー]?\d{4}|0120[-\sー]?\d{3}[-\sー]?\d{3}|0570[-\sー]?\d{3}[-\sー]?\d{3}|0[1-9]\d{0,3}[-\sー]\d{1,4}[-\sー]\d{4}|0[1-9]\d{8})(?![A-Za-z0-9])/g,
        /(?<!\d)(?:\+\d{1,3}[\s-]?(?:\(\d{1,4}\)[\s-]?)?\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}|\(\d{3}\)[\s-]?\d{3}[\s-]?\d{4})(?!\d)/g,
      ],
      validate: (matchText) => {
        const clean = matchText.trim();
        // Reject common date patterns (e.g. 02-12-2026, 2026-02-12)
        if (/^\d{2}[-/]\d{2}[-/](?:19|20)\d{2}$/.test(clean) || /^(?:19|20)\d{2}[-/]\d{2}[-/]\d{2}$/.test(clean)) {
          return false;
        }
        const digits = clean.replace(/\D/g, '');
        if (clean.startsWith('0')) {
          if (/^0(?:[5789]0|800)/.test(digits)) {
            return digits.length === 11;
          }
          // Standard Japanese landline / 0120 / 0570 must be exactly 10 digits (blocks 8-digit dates like 02-12-2026)
          return digits.length === 10 && !digits.startsWith('00');
        }
        return digits.length >= 10 && digits.length <= 15;
      },
    },
    {
      category: 'postal',
      priority: 80,
      patterns: [
        /〒\s?\d{3}-?\d{4}/g,
        /(?:郵便番号|ZIP|Postal)[\s:：#]*\d{3}-\d{4}\b/gi,
        new RegExp(`${JP_PREFECTURES}[一-龥々ヶヵァ-ヶぁ-ん]{1,12}[市区町村郡][一-龥々ヶヵァ-ヶぁ-ん0-9a-zA-Z\\-丁目番号ー\\s]{2,32}`, 'g'),
      ],
    },
    {
      category: 'money',
      priority: 75,
      patterns: [
        /[¥￥]\s?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g,
        /(?:[$€£]\s?\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|[$€£]\s?\d{2,}(?:\.\d{1,2})?)/g,
        /(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s?(?:億円|万円|千円|円)/g,
      ],
    },
    {
      category: 'jpOrgName',
      priority: 70,
      patterns: [
        new RegExp(`${JP_CORP_DESIGNATORS_SOURCE}\\s?[一-龥々ヶヵァ-ヶぁ-んA-Za-z0-9・ー＆&]{1,18}`, 'g'),
        new RegExp(`[一-龥々ヶヵァ-ヶぁ-んA-Za-z0-9・ー＆&]{1,18}\\s?${JP_CORP_DESIGNATORS_SOURCE}`, 'g'),
        /[一-龥々ヶヵ]{1,4}[\s　]?[一-龥々ヶヵぁ-んァ-ヶ]{1,4}様(?![式子々態相])/g,
      ],
      validate: (matchText) => {
        const clean = matchText.replace(/[\s　]/g, '');
        if (HONORIFIC_BLOCKLIST.has(clean)) return false;
        for (const blocked of HONORIFIC_BLOCKLIST) {
          if (clean.endsWith(blocked)) return false;
        }
        return true;
      },
    },
  ];

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Infers a likely PII category from a spreadsheet column header name.
   * Useful for masking bare person/company names or raw numeric amount columns in CSV/Excel.
   */
  function detectHeaderCategory(headerName) {
    const h = String(headerName || '').normalize('NFKC').trim().toLowerCase();
    if (!h) return null;
    if (/(メール|email|e-mail|mail)/i.test(h)) return 'email';
    if (/(電話|携帯|tel|phone|fax)/i.test(h)) return 'phone';
    if (/(インボイス|適格請求書|登録番号|法人番号|マイナンバー|tax.?id|invoice.?no)/i.test(h)) return 'invoice';
    if (/(住所|所在地|郵便番号|address|zip|postal)/i.test(h)) return 'postal';
    if (/(金額|売上|単価|請求額|支払額|報酬|給与|年収|総額|小計|合計|amount|price|salary|revenue|total)/i.test(h)) return 'money';
    if (/(氏名|名前|担当者|顧客名|代表者|社員名|full.?name|person|contact.?name)/i.test(h)) return 'jpPerson';
    if (/(会社名|企業名|取引先|法人名|社名|組織|company|organization|client|vendor)/i.test(h)) return 'jpOrgName';
    return null;
  }

  function findMatches(originalText, options) {
    if (!originalText || typeof originalText !== 'string' || originalText.trim().length < 2) {
      return [];
    }

    const opts = options || {};
    const enabledCategories = Object.assign(
      {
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
      opts.categories || {}
    );

    const normalized = normalizeFullWidth(originalText);
    const rawMatches = [];

    for (const det of DETECTORS) {
      if (!enabledCategories[det.category]) continue;
      for (const regex of det.patterns) {
        regex.lastIndex = 0;
        let m;
        while ((m = regex.exec(normalized)) !== null) {
          if (!m[0]) break;
          const start = m.index;
          const end = start + m[0].length;
          const exactOriginal = originalText.slice(start, end);
          if (det.validate && !det.validate(m[0], exactOriginal)) continue;
          rawMatches.push({
            start,
            end,
            text: exactOriginal,
            category: det.category,
            priority: det.priority,
          });
        }
      }
    }

    // Custom user-supplied sensitive terms (Pro) — reuse precompiled regex when supplied
    if (enabledCategories.custom) {
      let termRe = opts.customTermsRegex || null;
      if (!termRe && Array.isArray(opts.customTerms) && opts.customTerms.length > 0) {
        termRe = compileCustomTermsRegex(opts.customTerms);
      }
      if (termRe) {
        termRe.lastIndex = 0;
        let tm;
        while ((tm = termRe.exec(originalText)) !== null) {
          if (!tm[0]) break;
          rawMatches.push({
            start: tm.index,
            end: tm.index + tm[0].length,
            text: tm[0],
            category: 'custom',
            priority: 65,
          });
        }
      }
    }

    if (rawMatches.length === 0) return [];

    rawMatches.sort((a, b) => {
      if (a.start !== b.start) return a.start - b.start;
      if (b.priority !== a.priority) return b.priority - a.priority;
      return b.end - b.start - (a.end - a.start);
    });

    const accepted = [];
    for (const cand of rawMatches) {
      const overlaps = accepted.some((acc) => cand.start < acc.end && cand.end > acc.start);
      if (!overlaps) accepted.push(cand);
    }

    accepted.sort((a, b) => a.start - b.start);
    return accepted;
  }

  function sanitizeText(text, options) {
    if (!text || typeof text !== 'string') return '';
    const matches = findMatches(text, options);
    if (!matches.length) return text;
    const isJa = !options || (options.locale || 'ja') === 'ja';
    const placeholder = isJa ? '[非公開]' : '[REDACTED]';
    let out = '';
    let cursor = 0;
    for (const m of matches) {
      out += text.slice(cursor, m.start) + placeholder;
      cursor = m.end;
    }
    out += text.slice(cursor);
    return out;
  }

  function compileCustomTermsRegex(customTerms) {
    if (!Array.isArray(customTerms) || customTerms.length === 0) return null;
    const cleanedTerms = customTerms
      .map((t) => String(t || '').trim())
      .filter((t) => t.length >= 2)
      .sort((a, b) => b.length - a.length);
    if (cleanedTerms.length === 0) return null;
    return new RegExp(cleanedTerms.map(escapeRegex).join('|'), 'gi');
  }

  const api = {
    FREE_CATEGORIES,
    PRO_CATEGORIES,
    JP_CORP_DESIGNATORS_SOURCE,
    normalizeFullWidth,
    passesLuhn,
    detectHeaderCategory,
    compileCustomTermsRegex,
    findMatches,
    sanitizeText,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.CellCloakDetector = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
