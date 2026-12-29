/**
 * CellCloak Zero-Dependency Encoding Engine (100% On-Device)
 *
 * - Auto-detects UTF-8 (BOM / no BOM), UTF-16LE/BE, Shift-JIS (CP932), and EUC-JP.
 * - Repairs macOS NFD decomposed dakuten/handakuten (e.g. カ + \u3099 -> ガ).
 * - Encodes UTF-8 with BOM and full CP932 (Windows-31J / Shift-JIS) with zero external libraries
 *   by dynamically inverting the browser/Node built-in WHATWG Shift_JIS TextDecoder once (~2ms).
 */
(function (root) {
  'use strict';

  const utf8Encoder = new TextEncoder();

  // Lazily initialized Unicode code point -> CP932 byte array (number or [lead, trail])
  let cp932EncodeMap = null;

  function buildCp932Map() {
    if (cp932EncodeMap) return cp932EncodeMap;
    const map = new Map();
    const dec = new TextDecoder('shift-jis', { fatal: false });

    // Single-byte ASCII (0x00..0x7F)
    for (let b = 0x00; b <= 0x7f; b++) {
      map.set(b, [b]);
    }

    // Half-width katakana (0xA1..0xDF)
    const hwBytes = new Uint8Array(0xdf - 0xa1 + 1);
    for (let i = 0; i < hwBytes.length; i++) hwBytes[i] = 0xa1 + i;
    const hwStr = dec.decode(hwBytes);
    for (let i = 0; i < hwStr.length; i++) {
      const cp = hwStr.codePointAt(i);
      if (cp !== 0xfffd && !map.has(cp)) {
        map.set(cp, [0xa1 + i]);
      }
    }

    // Double-byte Shift-JIS / CP932 (lead: 0x81..0x9F, 0xE0..0xFC; trail: 0x40..0x7E, 0x80..0xFC)
    const leads = [];
    for (let b = 0x81; b <= 0x9f; b++) leads.push(b);
    for (let b = 0xe0; b <= 0xfc; b++) leads.push(b);

    const trails = [];
    for (let b = 0x40; b <= 0x7e; b++) trails.push(b);
    for (let b = 0x80; b <= 0xfc; b++) trails.push(b);

    // Batch decode per lead using 0x1F separator for exact 1-to-1 pair alignment
    for (let li = 0; li < leads.length; li++) {
      const lead = leads[li];
      const chunk = new Uint8Array(trails.length * 3);
      for (let ti = 0; ti < trails.length; ti++) {
        chunk[ti * 3] = lead;
        chunk[ti * 3 + 1] = trails[ti];
        chunk[ti * 3 + 2] = 0x1f;
      }
      const decoded = dec.decode(chunk);
      const parts = decoded.split('\u001f');
      for (let ti = 0; ti < trails.length && ti < parts.length; ti++) {
        const ch = parts[ti];
        if (ch.length === 1) {
          const cp = ch.codePointAt(0);
          if (cp !== 0xfffd && !map.has(cp)) {
            map.set(cp, [lead, trails[ti]]);
          }
        } else if (ch.length === 2 && ch.codePointAt(0) > 0xffff) {
          // Surrogate pair (if any)
          const cp = ch.codePointAt(0);
          if (!map.has(cp)) {
            map.set(cp, [lead, trails[ti]]);
          }
        }
      }
    }

    // Crucial Windows-31J / macOS / Unicode compatibility aliases
    const compatAliases = [
      [0x301c, [0x81, 0x60]], // WAVE DASH 〜 -> FULLWIDTH TILDE (CP932 0x8160)
      [0x2212, [0x81, 0x7c]], // MINUS SIGN − -> FULLWIDTH HYPHEN-MINUS (CP932 0x817C)
      [0x2014, [0x81, 0x5c]], // EM DASH — -> HORIZONTAL BAR (CP932 0x815C)
      [0x2016, [0x81, 0x61]], // DOUBLE VERTICAL LINE ‖ -> CP932 0x8161
      [0x00a2, [0x81, 0x91]], // CENT SIGN ¢
      [0x00a3, [0x81, 0x92]], // POUND SIGN £
      [0x00ac, [0x81, 0xca]], // NOT SIGN ¬
      [0x00a5, [0x81, 0x8f]], // YEN SIGN ¥ -> FULLWIDTH YEN SIGN ￥
      [0x00a0, [0x20]], // NBSP -> ASCII space (avoids '?' corruption in CP932 CSVs)
    ];
    for (const [cp, bytes] of compatAliases) {
      if (!map.has(cp)) {
        map.set(cp, bytes);
      }
    }

    cp932EncodeMap = map;
    return map;
  }

  function hasBom(bytes) {
    if (!bytes || bytes.length < 2) return null;
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return { encoding: 'utf-8-bom', offset: 3 };
    }
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return { encoding: 'utf-16le', offset: 2 };
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return { encoding: 'utf-16be', offset: 2 };
    }
    return null;
  }

  function tryDecodeStrictUtf8(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (_e) {
      return null;
    }
  }

  function findFirstHighByte(bytes) {
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] >= 0x80) return i;
    }
    return -1;
  }

  /**
   * Scores how natural a decoded Japanese/English business text looks.
   * Starts sampling from the first non-ASCII character so large ASCII headers never mask EUC-JP/Shift-JIS.
   */
  function scoreDecodedText(text) {
    if (!text) return 0;
    let firstNonAscii = 0;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) >= 0x80) {
        firstNonAscii = i;
        break;
      }
    }
    const sample = text.length - firstNonAscii > 32768
      ? text.slice(firstNonAscii, firstNonAscii + 32768)
      : text.slice(firstNonAscii);
    let score = 0;
    let replacements = 0;
    let weirdControls = 0;
    let jpCommon = 0;
    let halfKatakana = 0;
    let rareCjk = 0;

    for (let i = 0; i < sample.length; i++) {
      const c = sample.charCodeAt(i);
      if (c === 0xfffd) {
        replacements++;
      } else if ((c >= 0x00 && c < 0x09) || (c >= 0x0e && c <= 0x1f) || (c >= 0x7f && c <= 0x9f)) {
        weirdControls++;
      } else if ((c >= 0x3041 && c <= 0x3096) || (c >= 0x30a1 && c <= 0x30fa)) {
        // Hiragana & Full-width Katakana (strongest signal of proper Japanese decoding)
        jpCommon += 3;
      } else if (c >= 0x3000 && c <= 0x303f) {
        // CJK symbols & punctuation (、。「」　)
        jpCommon += 2;
      } else if (c >= 0x4e00 && c <= 0x9fff) {
        // Common CJK Unified Ideographs
        jpCommon += 1.5;
      } else if (c >= 0xff01 && c <= 0xff5e) {
        // Full-width ASCII
        jpCommon += 1.2;
      } else if (c >= 0xff61 && c <= 0xff9f) {
        // Half-width katakana (sometimes legit, very frequent in UTF-8/EUC-JP misread as Shift-JIS)
        halfKatakana++;
      } else if ((c >= 0x00c0 && c <= 0x024f) || (c >= 0x0400 && c <= 0x04ff)) {
        // Accented Latin / Cyrillic
        score += 0.2;
      } else if (c >= 0xe000 && c <= 0xf8ff) {
        rareCjk++;
      }
    }

    score += jpCommon;
    score -= replacements * 25;
    score -= weirdControls * 15;
    score -= halfKatakana * 1.2;
    score -= rareCjk * 5;
    return score;
  }

  /**
   * Byte-level structural validity score for EUC-JP vs Shift-JIS.
   * Starts from the first non-ASCII byte so files with >32KB ASCII prefixes are still scored accurately.
   */
  function scoreByteStructure(bytes, encoding, startOffset) {
    const start = typeof startOffset === 'number' && startOffset > 0 ? startOffset : 0;
    const len = Math.min(bytes.length, start + 32768);
    let validPairs = 0;
    let invalidBytes = 0;

    if (encoding === 'shift-jis') {
      for (let i = start; i < len; i++) {
        const b = bytes[i];
        if (b <= 0x7f) continue;
        if (b >= 0xa1 && b <= 0xdf) {
          // Half-width katakana single byte (weak signal compared to valid 2-byte)
          validPairs += 0.1;
          continue;
        }
        if ((b >= 0x81 && b <= 0x9f) || (b >= 0xe0 && b <= 0xfc)) {
          if (i + 1 < len) {
            const b2 = bytes[i + 1];
            if ((b2 >= 0x40 && b2 <= 0x7e) || (b2 >= 0x80 && b2 <= 0xfc)) {
              validPairs += 2;
              i++;
              continue;
            }
          }
          invalidBytes += 3;
        } else {
          invalidBytes += 3;
        }
      }
    } else if (encoding === 'euc-jp') {
      for (let i = start; i < len; i++) {
        const b = bytes[i];
        if (b <= 0x7f) continue;
        if (b === 0x8e && i + 1 < len && bytes[i + 1] >= 0xa1 && bytes[i + 1] <= 0xdf) {
          validPairs += 1;
          i++;
          continue;
        }
        if (b === 0x8f && i + 2 < len && bytes[i + 1] >= 0xa1 && bytes[i + 1] <= 0xfe && bytes[i + 2] >= 0xa1 && bytes[i + 2] <= 0xfe) {
          validPairs += 2;
          i += 2;
          continue;
        }
        if (b >= 0xa1 && b <= 0xfe) {
          if (i + 1 < len && bytes[i + 1] >= 0xa1 && bytes[i + 1] <= 0xfe) {
            validPairs += 2;
            i++;
            continue;
          }
          invalidBytes += 3;
        } else {
          invalidBytes += 3;
        }
      }
    }

    return validPairs - invalidBytes * 5;
  }

  function decodeWithEncoding(bytes, encoding) {
    const normalizedEnc = (encoding || 'utf-8').toLowerCase();
    if (normalizedEnc === 'utf-8-bom') {
      const offset = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(offset));
    }
    if (normalizedEnc === 'utf-16le') {
      const offset = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe ? 2 : 0;
      return new TextDecoder('utf-16le', { fatal: false }).decode(bytes.subarray(offset));
    }
    if (normalizedEnc === 'utf-16be') {
      const offset = bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff ? 2 : 0;
      return new TextDecoder('utf-16be', { fatal: false }).decode(bytes.subarray(offset));
    }
    const label = normalizedEnc === 'cp932' || normalizedEnc === 'sjis' ? 'shift-jis' : normalizedEnc;
    return new TextDecoder(label, { fatal: false }).decode(bytes);
  }

  function detectAndDecode(inputBytes, forcedEncoding) {
    const bytes = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
    if (forcedEncoding && forcedEncoding !== 'auto') {
      const text = decodeWithEncoding(bytes, forcedEncoding);
      return {
        text,
        encoding: forcedEncoding,
        bom: Boolean(hasBom(bytes)),
        confidence: 1,
      };
    }

    // 1. Explicit BOM check
    const bomInfo = hasBom(bytes);
    if (bomInfo) {
      const text = decodeWithEncoding(bytes, bomInfo.encoding);
      return {
        text,
        encoding: bomInfo.encoding,
        bom: true,
        confidence: 1,
      };
    }

    // 2. Pure ASCII -> UTF-8
    const firstHighByte = findFirstHighByte(bytes);
    if (firstHighByte === -1) {
      return {
        text: decodeWithEncoding(bytes, 'utf-8'),
        encoding: 'utf-8',
        bom: false,
        confidence: 1,
      };
    }

    // 3. Strict UTF-8 check (single decode pass)
    const utf8Text = tryDecodeStrictUtf8(bytes);
    if (utf8Text !== null) {
      return {
        text: utf8Text,
        encoding: 'utf-8',
        bom: false,
        confidence: 0.99,
      };
    }

    // 4. Compare Shift-JIS (CP932) vs EUC-JP starting from the first non-ASCII byte
    const sjisText = decodeWithEncoding(bytes, 'shift-jis');
    const eucText = decodeWithEncoding(bytes, 'euc-jp');

    const sjisScore = scoreDecodedText(sjisText) + scoreByteStructure(bytes, 'shift-jis', firstHighByte);
    const eucScore = scoreDecodedText(eucText) + scoreByteStructure(bytes, 'euc-jp', firstHighByte);

    if (eucScore > sjisScore) {
      return {
        text: eucText,
        encoding: 'euc-jp',
        bom: false,
        confidence: 0.92,
      };
    }

    return {
      text: sjisText,
      encoding: 'shift-jis',
      bom: false,
      confidence: 0.94,
    };
  }

  /**
   * Normalizes ONLY base + combining-mark sequences (e.g. macOS NFD kana カ+\u3099 -> ガ,
   * Latin combining diacritics e+\u0301 -> é) without touching standalone CJK compatibility
   * ideographs (U+FA10..U+FA2D, U+F929, U+F9DC) or U+212B (Å) that exist in CP932.
   */
  function normalizeCombiningOnly(text) {
    return String(text == null ? '' : text).replace(
      /(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\u3099\u309a\u0300-\u036f])[\u3099\u309a\u0300-\u036f]+/g,
      (seq) => seq.normalize('NFC')
    );
  }

  /**
   * Repairs macOS NFD decomposed dakuten/handakuten (e.g. カ + \u3099 -> ガ) and combining diacritics
   * while preserving standalone CP932 compatibility ideographs (神, 福, 塚, 凞, 蘒, Å, etc.).
   */
  function repairNfd(text) {
    if (!text || typeof text !== 'string') {
      return { text: '', repairedCount: 0 };
    }
    // Count combining marks (primarily Japanese NFD \u3099 / \u309A and combining diacritics \u0300-\u036F)
    const combiningMatches = text.match(/[\u3099\u309a\u0300-\u036f]/g);
    if (!combiningMatches || combiningMatches.length === 0) {
      return { text, repairedCount: 0 };
    }
    const normalized = normalizeCombiningOnly(text);
    const remaining = normalized.match(/[\u3099\u309a\u0300-\u036f]/g);
    const repairedCount = Math.max(0, combiningMatches.length - (remaining ? remaining.length : 0));
    return { text: normalized, repairedCount };
  }

  function encodeUtf8(text) {
    return utf8Encoder.encode(String(text == null ? '' : text));
  }

  function encodeUtf8Bom(text) {
    const body = utf8Encoder.encode(String(text == null ? '' : text));
    const out = new Uint8Array(body.length + 3);
    out[0] = 0xef;
    out[1] = 0xbb;
    out[2] = 0xbf;
    out.set(body, 3);
    return out;
  }

  function encodeCp932(text, fallbackByte) {
    const map = buildCp932Map();
    const fb = typeof fallbackByte === 'number' ? fallbackByte : 0x3f; // '?'
    // Only compose NFD combining sequences so CP932 compatibility ideographs (神/福/凞/蘒/Å) are never altered or broken.
    const str = normalizeCombiningOnly(text);
    const out = [];
    let unmappableCount = 0;
    const unmappableSet = new Set();

    for (const ch of str) {
      const cp = ch.codePointAt(0);
      const mapped = map.get(cp);
      if (mapped) {
        for (let i = 0; i < mapped.length; i++) out.push(mapped[i]);
      } else {
        out.push(fb);
        unmappableCount++;
        if (unmappableSet.size < 20) unmappableSet.add(ch);
      }
    }

    return {
      bytes: new Uint8Array(out),
      unmappableCount,
      unmappableChars: Array.from(unmappableSet),
    };
  }

  const api = {
    detectAndDecode,
    decodeWithEncoding,
    repairNfd,
    encodeUtf8,
    encodeUtf8Bom,
    encodeCp932,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.CellCloakEncoding = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
