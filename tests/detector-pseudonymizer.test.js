'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Detector = require('../public/lib/detector.js');
const Pseudonymizer = require('../public/lib/pseudonymizer.js');

describe('PII Detector (Free & Japan Business Pro)', () => {
  it('detects all Japanese business PII categories while ignoring false-positive honorifics', () => {
    const sample =
      '株式会社山田商事の田中太郎様（taro@yamada.co.jp / 090-1234-5678 / T1234567890123 / ¥1,250,000 / 東京都千代田区丸の内1-1-1）へ送付。お客様や仕様は除外。';
    const matches = Detector.findMatches(sample);
    const cats = new Set(matches.map((m) => m.category));
    assert.ok(cats.has('jpOrgName'));
    assert.ok(cats.has('email'));
    assert.ok(cats.has('phone'));
    assert.ok(cats.has('invoice'));
    assert.ok(cats.has('money'));
    assert.ok(cats.has('postal'));
    // False positives blocked
    assert.equal(matches.some((m) => m.text.includes('お客様')), false);
    assert.equal(matches.some((m) => m.text.includes('仕様')), false);
  });

  it('detects uncomma-d yen amounts, hiragana company names, 050 phones, and unhyphenated postal codes', () => {
    const sample = '株式会社みずほ銀行 / 請求 ¥1250000 と 480000円 / 05012345678 / 〒1500002';
    const matches = Detector.findMatches(sample);
    assert.ok(matches.some((m) => m.category === 'jpOrgName' && m.text === '株式会社みずほ銀行'));
    assert.ok(matches.some((m) => m.category === 'money' && m.text === '¥1250000'));
    assert.ok(matches.some((m) => m.category === 'money' && m.text === '480000円'));
    assert.ok(matches.some((m) => m.category === 'phone' && m.text === '05012345678'));
    assert.ok(matches.some((m) => m.category === 'postal' && m.text === '〒1500002'));
  });

  it('validates credit cards via Luhn and detects API secrets without false-positiving on invoice T-numbers', () => {
    const text = 'Key sk-proj-abcd1234567890efghijkl valid 4532-0151-1283-0366 invalid 4532-0151-1283-0367';
    const matches = Detector.findMatches(text);
    assert.equal(matches.filter((m) => m.category === 'secrets').length, 1);
    const cards = matches.filter((m) => m.category === 'card');
    assert.equal(cards.length, 1);
    assert.equal(cards[0].text, '4532-0151-1283-0366');

    // Regression test: Free mode (invoice: false, card: true) must NEVER misclassify T9876543210987 as a credit card!
    const freeMatches = Detector.findMatches('T9876543210987, T1234567890123, 9876543210987', {
      categories: { email: true, phone: true, card: true, secrets: true, invoice: false, money: false, postal: false, jpOrgName: false, custom: false },
    });
    assert.equal(freeMatches.filter((m) => m.category === 'card').length, 0);
  });

  it('handles iteration marks (々ヶヵ), unhyphenated landlines, 0800, lowercase invoice t, extra JP corps, and blocks date false positives', () => {
    const sample =
      '東京都渋谷区代々木1-2-3 / 石川県野々市市本町2-1 / 佐々木 太郎様 / 医療法人社団青葉会 / 学校法人未来学園 / t1234567890123 / 0312345678 / 0800-123-4567 / 郵便番号: 150-0001 / 日付 02-12-2026';
    const matches = Detector.findMatches(sample);
    assert.ok(matches.some((m) => m.category === 'postal' && m.text.includes('代々木1-2-3')));
    assert.ok(matches.some((m) => m.category === 'postal' && m.text.includes('野々市市')));
    assert.ok(matches.some((m) => m.category === 'postal' && m.text.includes('150-0001')));
    assert.ok(matches.some((m) => m.category === 'jpOrgName' && m.text === '佐々木 太郎様'));
    assert.ok(matches.some((m) => m.category === 'jpOrgName' && m.text === '医療法人社団青葉会'));
    assert.ok(matches.some((m) => m.category === 'jpOrgName' && m.text === '学校法人未来学園'));
    assert.ok(matches.some((m) => m.category === 'invoice' && m.text === 't1234567890123'));
    assert.ok(matches.some((m) => m.category === 'phone' && m.text === '0312345678'));
    assert.ok(matches.some((m) => m.category === 'phone' && m.text === '0800-123-4567'));
    // Date 02-12-2026 must NEVER false-positive as a phone number!
    assert.equal(matches.some((m) => m.category === 'phone' && m.text.includes('2026')), false);
  });
});

describe('Consistent Reversible Pseudonymizer & Restoration', () => {
  it('assigns consistent dummy tokens across multiple rows and files and restores 100% accurately', () => {
    const session = Pseudonymizer.createSession({
      locale: 'ja',
      mode: 'dummy',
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
      customTerms: ['極秘案件X'],
    });

    const grid1 = [
      ['取引先', '担当者', 'メール', 'インボイス', '金額', '備考'],
      ['株式会社山田商事', '田中太郎様', 'taro@yamada.co.jp', 'T1234567890123', '¥1,250,000', '極秘案件X'],
      ['株式会社山田商事', '佐藤花子様', 'taro@yamada.co.jp', 'T1234567890123', '¥480,000', '通常'],
    ];

    const grid2 = [
      ['取引先', 'メール'],
      ['株式会社山田商事', 'taro@yamada.co.jp'],
    ];

    const res1 = session.transformGrid(grid1, { hasHeader: true });
    const res2 = session.transformGrid(grid2, { hasHeader: true });

    // Consistent tokens across rows & across files
    assert.equal(res1.grid[1][0], '会社_001');
    assert.equal(res1.grid[2][0], '会社_001');
    assert.equal(res2.grid[1][0], '会社_001');

    assert.equal(res1.grid[1][1], '人物_001様');
    assert.equal(res1.grid[2][1], '人物_002様');
    assert.equal(res1.grid[1][2], 'user_001@example.invalid');
    assert.equal(res2.grid[1][1], 'user_001@example.invalid');
    assert.equal(res1.grid[1][3], 'T0000000000001');
    assert.equal(res1.grid[1][4], '[金額_001]');
    assert.equal(res1.grid[1][5], '[機密_001]');

    const vault = session.exportVault();
    assert.equal(vault.version, 1);
    assert.ok(vault.entryCount >= 6);

    // Simulate an AI response using the dummy tokens and restore it
    const aiReply =
      '分析結果: 会社_001（担当: 人物_001様、人物_002様 / user_001@example.invalid / T0000000000001）は極秘プロジェクト [機密_001] として [金額_001] を請求しています。';
    const restored = Pseudonymizer.restoreText(aiReply, vault);
    assert.equal(restored.ok, true);
    assert.equal(restored.restoredCount, 7);
    assert.equal(
      restored.text,
      '分析結果: 株式会社山田商事（担当: 田中太郎様、佐藤花子様 / taro@yamada.co.jp / T1234567890123）は極秘プロジェクト 極秘案件X として ¥1,250,000 を請求しています。'
    );

    // Also verify grid restoration roundtrip
    const restoredGrid = Pseudonymizer.restoreGrid(res1.grid, vault);
    assert.equal(restoredGrid.ok, true);
    assert.deepEqual(restoredGrid.grid, grid1);
  });

  it('prevents chained or partial token corruption via single-pass longest-token-first restore', () => {
    const vault = {
      version: 1,
      entries: [
        { token: '会社_001', original: '会社_0010関連社' },
        { token: '会社_0010', original: '株式会社テン' },
      ],
    };
    const res = Pseudonymizer.restoreText('A=会社_001, B=会社_0010', vault);
    assert.equal(res.ok, true);
    assert.equal(res.text, 'A=会社_0010関連社, B=株式会社テン');
  });

  it('separates honorific 様 outside person token, normalizes NFKC header-hint digits, and avoids token collisions', () => {
    const session = Pseudonymizer.createSession({
      locale: 'ja',
      mode: 'dummy',
      categories: { email: true, phone: true, card: true, secrets: true, invoice: true, postal: true, money: true, jpOrgName: true, custom: false },
    });
    const grid = [
      ['取引先名', '担当者', '金額', '郵便番号', 'メモ'],
      ['株式会社アルファ', '佐々木太郎様', '１，２５０，０００', '150-0001', '既存テキストに会社_001あり'],
    ];
    const res = session.transformGrid(grid, { hasHeader: true, useHeaderHints: true });
    // Collision avoidance skips 会社_001 because original data literally contains "会社_001"
    assert.equal(res.grid[1][0], '会社_002');
    // Honorific 様 kept outside token
    assert.equal(res.grid[1][1], '人物_001様');
    // Full-width digits in amount column normalized via NFKC and masked
    assert.equal(res.grid[1][2], '[金額_001]');
    // Bare postal code masked via column hint
    assert.equal(res.grid[1][3], '000-0001');

    const vault = session.exportVault();
    // AI changes honorific from 様 to さん -> still restores base name accurately!
    const aiText = '会社_002の人物_001さんへの請求は[金額_001]です。';
    const restored = Pseudonymizer.restoreText(aiText, vault);
    assert.equal(restored.text, '株式会社アルファの佐々木太郎さんへの請求は１，２５０，０００です。');
  });
});
