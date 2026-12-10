import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { mergeCatalog } from '../merge-catalog.ts';

// `pnpm translate` must keep the same existing keys i18next-parser kept, or
// edited locale files drift without the CI check noticing.
describe('mergeCatalog', function () {
  it('keeps context variants and removes plural forms of a key that is no longer plural', function () {
    const merged = mergeCatalog(
      { Tags: 'Catégories', 'Gift for {count} months': '' },
      {
        Tags: 'Catégories',
        Tags_short: 'Cat.',
        Tags_other: 'Catégories (plural)',
        'Gift for {count} months_one': 'Cadeau pour {count} mois',
        'Gift for {count} months_other': 'Cadeau pour {count} mois',
      },
    );

    assert.deepEqual(merged, {
      'Gift for {count} months': '',
      Tags: 'Catégories',
      Tags_short: 'Cat.',
    });
  });

  it('keeps plural forms of a key that is still plural, and removes everything else', function () {
    const merged = mergeCatalog(
      { '{count} month_one': '{count} miesiąc', '{count} month_other': '{count} miesiąca' },
      {
        '{count} month': 'miesiąc',
        '{count} month_one': '{count} miesiąc',
        '{count} month_few': '{count} miesiące',
        '{count} month_other': '{count} miesiąca',
        'Removed message': 'Usunięta',
        'Removed message_short': 'Usun.',
      },
    );

    assert.deepEqual(merged, {
      '{count} month_one': '{count} miesiąc',
      '{count} month_few': '{count} miesiące',
      '{count} month_other': '{count} miesiąca',
    });
  });

  it('sorts keys case-insensitively, with plural forms in CLDR order after their base', function () {
    const merged = mergeCatalog(
      { b: '', Key_other: '', A: '', Key_one: '', Key_zero: '', c: '' },
      {},
    );

    assert.deepEqual(Object.keys(merged), ['A', 'b', 'c', 'Key_zero', 'Key_one', 'Key_other']);
  });
});
