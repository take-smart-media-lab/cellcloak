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
});
