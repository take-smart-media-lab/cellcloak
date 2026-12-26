'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const Cleaner = require('../public/lib/cleaner.js');
const Recipes = require('../public/lib/recipes.js');

describe('Data Cleaner & Japanese Fuzzy Deduplication (名寄せ)', () => {
  it('merges Japanese corporate designator variations and fills blank fields', () => {
    const grid = [
      ['取引先名', 'メール', '住所'],
      ['　株式会社山田商事 ', 'info@yamada.co.jp', ''],
      ['(株)山田商事', '', '東京都千代田区1-1'],
      ['㈱ 山田商事', 'other@yamada.co.jp', ''],
      ['', '', ''],
      ['合同会社サクラ', 'hi@sakura.jp', '大阪府'],
    ];

    const res = Cleaner.cleanGrid(grid, {
      hasHeader: true,
      removeEmptyRows: true,
      dedupEnabled: true,
      dedupMode: 'merge',
      dedupColumns: [0],
      normalizeCorp: true,
      normalizeKana: true,
    });

    assert.equal(res.stats.emptyRowsRemoved, 1);
    assert.equal(res.stats.duplicatesFound, 2);
    assert.equal(res.stats.duplicateGroups, 1);
    assert.equal(res.grid.length, 3); // header + 2 unique companies
    assert.equal(res.grid[1][0], '株式会社山田商事');
    assert.equal(res.grid[1][1], 'info@yamada.co.jp');
    assert.equal(res.grid[1][2], '東京都千代田区1-1'); // merged from duplicate row!
  });

  it('enforces the Free plan 300-row cap accurately', () => {
    const grid = [['ID', 'Val']];
    for (let i = 1; i <= 350; i++) {
      grid.push([String(i), `Row ${i}`]);
    }
    const res = Cleaner.cleanGrid(grid, { hasHeader: true, maxDataRows: 300 });
    assert.equal(res.stats.truncatedByFreeLimit, true);
    assert.equal(res.stats.totalRowsBeforeLimit, 350);
    assert.equal(res.stats.outputRows, 300);
    assert.equal(res.grid.length, 301);
  });

  it('preserves Katakana prolonged sound mark ー while normalizing digits and tracks exact changedCells after empty row removal', () => {
    const grid = [
      ['項目', '電話番号'],
      ['', ''],
      ['データ移行ユーザー', '０９０ー１２３４ー５６７８'],
      ['変更なし', '123'],
    ];
    const res = Cleaner.cleanGrid(grid, {
      hasHeader: true,
      removeEmptyRows: true,
      normalizeFullWidthAlnum: true,
    });
    assert.equal(res.grid.length, 3);
    assert.equal(res.grid[1][0], 'データ移行ユーザー'); // Katakana ー NOT corrupted!
    assert.equal(res.grid[1][1], '090-1234-5678');
    assert.equal(res.changedCells.has('1:1'), true);
    assert.equal(res.changedCells.has('2:0'), false); // Unchanged row after deleted empty row NOT falsely highlighted!
  });
});

describe('Transform Recipes Manager', () => {
  it('persists, lists, and deletes custom recipes cleanly in storage', () => {
    const mem = new Map();
    const mockStorage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
    };

    const added = Recipes.addRecipe('月次経理用', { piiEnabled: true, piiMode: 'dummy' }, mockStorage);
    assert.equal(added.ok, true);
    const all = Recipes.listAllRecipes(mockStorage);
    assert.ok(all.some((r) => r.name === '月次経理用'));
    assert.ok(all.length === Recipes.BUILTIN_RECIPES.length + 1);

    Recipes.deleteRecipe(added.recipe.id, mockStorage);
    assert.equal(Recipes.loadCustomRecipes(mockStorage).length, 0);
  });
});
