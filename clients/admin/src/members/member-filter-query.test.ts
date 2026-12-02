import { describe, expect, it } from 'vitest';
import { getMemberFields, memberFields } from './member-fields';
import {
  hasTimezoneSensitiveMemberFilter,
  isPredicateEnabled,
  parseMemberFilter,
  serializeMemberFilters,
} from './member-filter-query';
import type { FilterPredicate } from '@/shared/filters';

function stripIds(predicates: FilterPredicate[]) {
  return predicates.map((predicate) => ({
    field: predicate.field,
    operator: predicate.operator,
    values: predicate.values,
  }));
}

describe('member-filter-query', () => {
  it.each(['count.active_stripe_subscriptions', 'count.active_stripe_customers'])(
    'preserves the meaning of %s for both Yes and No filters',
    (field) => {
      for (const condition of ['>1', '<2']) {
        const nql = `${field}:${condition}`;
        const predicates = parseMemberFilter(nql, 'UTC');
        expect(predicates).toHaveLength(1);
        expect(predicates[0].field).toBe(field);
        expect(serializeMemberFilters(predicates, 'UTC')).toBe(nql);
      }
    },
  );
  it('parses subscribed lifecycle compounds and legacy email-disabled filters', () => {
    expect(
      stripIds(parseMemberFilter('(subscribed:true+email_disabled:0)', 'UTC', memberFields)),
    ).toEqual([{ field: 'subscribed', operator: 'is', values: ['subscribed'] }]);

    expect(
      stripIds(parseMemberFilter('(subscribed:false,email_disabled:1)', 'UTC', memberFields)),
    ).toEqual([{ field: 'subscribed', operator: 'is-not', values: ['subscribed'] }]);

    expect(stripIds(parseMemberFilter('(email_disabled:0)', 'UTC', memberFields))).toEqual([
      { field: 'subscribed', operator: 'is-not', values: ['email-disabled'] },
    ]);
  });

  it('leaves comparative clauses unread rather than reading them as their opposite', () => {
    const comparative = [
      'subscribed:-true',
      'email_disabled:>0',
      'email_disabled:-1',
      "(feedback.post_id:'post_123'+feedback.score:-1)",
      "(feedback.post_id:-'post_123'+feedback.score:1)",
      'newsletters.slug:>weekly',
    ];

    for (const filter of comparative) {
      expect(stripIds(parseMemberFilter(filter, 'UTC', memberFields))).toEqual([]);
    }
  });

  it('does not claim a pair whose partner clause is comparative', () => {
    for (const filter of [
      '(subscribed:-true+email_disabled:0)',
      '(newsletters.slug:>weekly+email_disabled:0)',
    ]) {
      expect(stripIds(parseMemberFilter(filter, 'UTC', memberFields))).toEqual([
        { field: 'subscribed', operator: 'is-not', values: ['email-disabled'] },
      ]);
    }
  });

  it('parses newsletter and feedback compounds', () => {
    expect(
      stripIds(
        parseMemberFilter('(newsletters.slug:weekly+email_disabled:0)', 'UTC', memberFields),
      ),
    ).toEqual([{ field: 'newsletters.weekly', operator: 'is', values: ['subscribed'] }]);

    expect(
      stripIds(
        parseMemberFilter("(feedback.post_id:'post_123'+feedback.score:1)", 'UTC', memberFields),
      ),
    ).toEqual([{ field: 'newsletter_feedback', operator: '1', values: ['post_123'] }]);
  });

  it('parses legacy scalar set filters and preserves singleton offer ids', () => {
    const parsed = parseMemberFilter("offer_redemptions:'offer_123'", 'UTC', memberFields);

    expect(stripIds(parsed)).toEqual([
      { field: 'offer_redemptions', operator: 'is-any', values: ['offer_123'] },
    ]);

    expect(serializeMemberFilters(parsed, 'UTC', memberFields)).toBe(
      "offer_redemptions:'offer_123'",
    );
  });

  it('writes labels a member holds every one of as an NQL all-of list, and reads it back', () => {
    const predicates: FilterPredicate[] = [
      { id: '1', field: 'label', operator: 'is-all', values: ['vip', 'founder'] },
    ];
    const filter = serializeMemberFilters(predicates, 'UTC', memberFields);

    expect(filter).toBe("label:['founder'+'vip']");
    expect(stripIds(parseMemberFilter(filter, 'UTC', memberFields))).toEqual([
      { field: 'label', operator: 'is-all', values: ['founder', 'vip'] },
    ]);
  });

  it('parses legacy scalar label filters into set predicates', () => {
    expect(stripIds(parseMemberFilter('label:vip', 'UTC', memberFields))).toEqual([
      { field: 'label', operator: 'is-any', values: ['vip'] },
    ]);
  });

  it('reads a label that reads as a number as text, and a null as no label it can name', () => {
    expect(stripIds(parseMemberFilter('label:[2024,vip]', 'UTC', memberFields))).toEqual([
      { field: 'label', operator: 'is-any', values: ['2024', 'vip'] },
    ]);
    expect(parseMemberFilter('label:-null', 'UTC', memberFields)).toEqual([]);
  });

  it('best-effort parses compat subscribed booleans into subscribed filters', () => {
    expect(stripIds(parseMemberFilter('subscribed:true', 'UTC', memberFields))).toEqual([
      { field: 'subscribed', operator: 'is', values: ['subscribed'] },
    ]);

    expect(stripIds(parseMemberFilter('subscribed:false', 'UTC', memberFields))).toEqual([
      { field: 'subscribed', operator: 'is', values: ['unsubscribed'] },
    ]);
  });

  it('keeps the other clauses when an unwrapped compound carries more than the pair', () => {
    expect(
      stripIds(
        parseMemberFilter("subscribed:true+email_disabled:0+name:~'x'", 'UTC', memberFields),
      ).map((p) => p.field),
    ).toEqual(['subscribed', 'subscribed', 'name']);

    expect(
      stripIds(
        parseMemberFilter(
          "subscribed:true+email_disabled:0+name:~'x'+status:paid",
          'UTC',
          memberFields,
        ),
      ).map((p) => p.field),
    ).toEqual(['subscribed', 'subscribed', 'name', 'status']);
  });

  it('drops an ungrouped feedback pair, because neither of its clauses reads alone', () => {
    expect(
      stripIds(
        parseMemberFilter("feedback.post_id:'p1'+feedback.score:1+name:~'x'", 'UTC', memberFields),
      ).map((p) => p.field),
    ).toEqual(['name']);
  });

  it('parses unwrapped compounds at the root', () => {
    expect(
      stripIds(parseMemberFilter('subscribed:true+email_disabled:0', 'UTC', memberFields)),
    ).toEqual([{ field: 'subscribed', operator: 'is', values: ['subscribed'] }]);

    expect(
      stripIds(parseMemberFilter('newsletters.slug:weekly+email_disabled:0', 'UTC', memberFields)),
    ).toEqual([{ field: 'newsletters.weekly', operator: 'is', values: ['subscribed'] }]);

    expect(
      stripIds(
        parseMemberFilter("feedback.post_id:'post_123'+feedback.score:1", 'UTC', memberFields),
      ),
    ).toEqual([{ field: 'newsletter_feedback', operator: '1', values: ['post_123'] }]);
  });

  it('serializes canonical member filters', () => {
    const predicates: FilterPredicate[] = [
      { id: '2', field: 'status', operator: 'is', values: ['paid'] },
      { id: '1', field: 'emails.post_id', operator: 'is', values: ['post_123'] },
      { id: '3', field: 'newsletters.weekly', operator: 'is', values: ['subscribed'] },
    ];

    expect(serializeMemberFilters(predicates, 'UTC', memberFields)).toBe(
      "(newsletters.slug:'weekly'+email_disabled:0)+emails.post_id:'post_123'+status:paid",
    );
  });

  it('canonicalizes compat subscribed booleans to member filter compounds', () => {
    const parsed = parseMemberFilter('subscribed:true', 'UTC', memberFields);

    expect(serializeMemberFilters(parsed, 'UTC', memberFields)).toBe(
      '(subscribed:true+email_disabled:0)',
    );
  });

  it('parses and serializes member date boundaries', () => {
    const parsed = parseMemberFilter(
      "created_at:<='2024-01-01T23:59:59.999Z'",
      'UTC',
      memberFields,
    );

    expect(stripIds(parsed)).toEqual([
      { field: 'created_at', operator: 'is-or-less', values: ['2024-01-01'] },
    ]);

    expect(serializeMemberFilters(parsed, 'UTC', memberFields)).toBe(
      "created_at:<='2024-01-01T23:59:59.999Z'",
    );
  });

  it('parses legacy member date URLs without ISO timezone markers', () => {
    const parsed = parseMemberFilter(
      "subscriptions.start_date:<='2022-02-01 23:59:59'",
      'UTC',
      memberFields,
    );

    expect(stripIds(parsed)).toEqual([
      { field: 'subscriptions.start_date', operator: 'is-or-less', values: ['2022-02-01'] },
    ]);
  });

  it('parses legacy UTC date URLs relative to the site timezone', () => {
    const parsed = parseMemberFilter(
      "subscriptions.start_date:<='2022-02-01 23:59:59'",
      'Europe/Stockholm',
      memberFields,
    );

    expect(stripIds(parsed)).toEqual([
      { field: 'subscriptions.start_date', operator: 'is-or-less', values: ['2022-02-02'] },
    ]);
  });

  it('round-trips member date boundaries in site timezones', () => {
    const parsed = parseMemberFilter(
      "created_at:<='2024-02-01T22:59:59.999Z'",
      'Europe/Stockholm',
      memberFields,
    );

    expect(stripIds(parsed)).toEqual([
      { field: 'created_at', operator: 'is-or-less', values: ['2024-02-01'] },
    ]);

    expect(serializeMemberFilters(parsed, 'Europe/Stockholm', memberFields)).toBe(
      "created_at:<='2024-02-01T22:59:59.999Z'",
    );
  });

  it('sorts clauses canonically on serialize', () => {
    const predicates: FilterPredicate[] = [
      { id: '2', field: 'status', operator: 'is', values: ['paid'] },
      { id: '1', field: 'label', operator: 'is-any', values: ['vip', 'alpha'] },
    ];

    expect(serializeMemberFilters(predicates, 'UTC', memberFields)).toBe(
      "label:['alpha','vip']+status:paid",
    );
  });

  it('round-trips canonical member examples', () => {
    const filter =
      "(feedback.post_id:'post_123'+feedback.score:1)+status:paid+subscriptions.current_period_end:<='2024-01-01T23:59:59.999Z'";
    const parsed = parseMemberFilter(filter, 'UTC', memberFields);

    expect(serializeMemberFilters(parsed, 'UTC', memberFields)).toBe(
      "(feedback.post_id:'post_123'+feedback.score:1)+status:paid+subscriptions.current_period_end:<='2024-01-01T23:59:59.999Z'",
    );
  });

  it('prefers grouped compound parsing over simple node fallback', () => {
    const parsed = parseMemberFilter('(subscribed:false,email_disabled:1)', 'UTC', memberFields);

    expect(stripIds(parsed)).toEqual([
      { field: 'subscribed', operator: 'is-not', values: ['subscribed'] },
    ]);
  });

  it('parses ordered member compounds alongside simple predicates', () => {
    const parsed = parseMemberFilter(
      "(subscribed:true+email_disabled:0)+(newsletters.slug:weekly+email_disabled:0)+(feedback.post_id:'post_123'+feedback.score:1)+status:paid",
      'UTC',
      memberFields,
    );

    expect(stripIds(parsed)).toEqual([
      { field: 'subscribed', operator: 'is', values: ['subscribed'] },
      { field: 'newsletters.weekly', operator: 'is', values: ['subscribed'] },
      { field: 'newsletter_feedback', operator: '1', values: ['post_123'] },
      { field: 'status', operator: 'is', values: ['paid'] },
    ]);
  });

  it('drops unsupported OR compounds during parse', () => {
    expect(parseMemberFilter('status:paid,label:vip', 'UTC', memberFields)).toEqual([]);
  });

  it('keeps supported siblings when unsupported OR compounds are present', () => {
    expect(
      stripIds(
        parseMemberFilter(
          "(status:paid,label:vip)+created_at:<='2024-02-01T23:59:59.999Z'",
          'UTC',
          memberFields,
        ),
      ),
    ).toEqual([{ field: 'created_at', operator: 'is-or-less', values: ['2024-02-01'] }]);
  });

  it('ignores malformed NQL input', () => {
    expect(parseMemberFilter('status:(', 'UTC', memberFields)).toEqual([]);
  });

  it('drops invalid member date values during parse', () => {
    expect(parseMemberFilter("created_at:<='not-a-date'", 'UTC', memberFields)).toEqual([]);
  });

  it('parses relative past-date filters into in-the-last predicates for every supported field', () => {
    expect(stripIds(parseMemberFilter('created_at:>=now-7d', 'UTC', memberFields))).toEqual([
      { field: 'created_at', operator: 'in-the-last', values: [7] },
    ]);

    expect(stripIds(parseMemberFilter('last_seen_at:>=now-30d', 'UTC', memberFields))).toEqual([
      { field: 'last_seen_at', operator: 'in-the-last', values: [30] },
    ]);

    expect(
      stripIds(parseMemberFilter('subscriptions.start_date:>=now-90d', 'UTC', memberFields)),
    ).toEqual([{ field: 'subscriptions.start_date', operator: 'in-the-last', values: [90] }]);
  });

  it('parses relative future-date filters into in-the-next predicates', () => {
    expect(
      stripIds(
        parseMemberFilter('subscriptions.current_period_end:<=now+14d', 'UTC', memberFields),
      ),
    ).toEqual([
      { field: 'subscriptions.current_period_end', operator: 'in-the-next', values: [14] },
    ]);
  });

  it('serializes in-the-last and in-the-next predicates with the relative now token', () => {
    expect(
      serializeMemberFilters(
        [{ id: '1', field: 'created_at', operator: 'in-the-last', values: [7] }],
        'UTC',
        memberFields,
      ),
    ).toBe('created_at:>=now-7d');

    expect(
      serializeMemberFilters(
        [
          {
            id: '1',
            field: 'subscriptions.current_period_end',
            operator: 'in-the-next',
            values: [14],
          },
        ],
        'UTC',
        memberFields,
      ),
    ).toBe('subscriptions.current_period_end:<=now+14d');
  });

  it('round-trips relative created_at predicates alongside other clauses', () => {
    const filter = 'created_at:>=now-30d+status:paid';
    const parsed = parseMemberFilter(filter, 'UTC', memberFields);

    expect(stripIds(parsed)).toEqual([
      { field: 'created_at', operator: 'in-the-last', values: [30] },
      { field: 'status', operator: 'is', values: ['paid'] },
    ]);

    expect(serializeMemberFilters(parsed, 'UTC', memberFields)).toBe(
      'created_at:>=now-30d+status:paid',
    );
  });

  it('drops invalid relative date predicates on serialize', () => {
    expect(
      serializeMemberFilters(
        [{ id: '1', field: 'created_at', operator: 'in-the-last', values: [0] }],
        'UTC',
        memberFields,
      ),
    ).toBeUndefined();

    expect(
      serializeMemberFilters(
        [{ id: '1', field: 'created_at', operator: 'in-the-last', values: ['7'] }],
        'UTC',
        memberFields,
      ),
    ).toBeUndefined();
  });

  it('drops the entire filter when a relative-date clause is mixed into a top-level OR', () => {
    // Top-level OR isn't flattened by parseMemberNode, so every clause —
    // including the non-relative `status:paid` — is dropped. Pinned to
    // catch silent regressions if OR support is added later.
    const parsed = parseMemberFilter('created_at:>=now-7d,status:paid', 'UTC', memberFields);

    expect(stripIds(parsed)).toEqual([]);
  });

  it('drops the degenerate now-0d form', () => {
    // The codec only accepts a relative-day count > 0 — both directions
    // (parse and serialize) defend the same predicate-shape invariant.
    expect(parseMemberFilter('created_at:>=now-0d', 'UTC', memberFields)).toEqual([]);
  });

  it('rejects relative day counts outside the safe-integer range on parse', () => {
    expect(parseMemberFilter('created_at:>=now-9999999999999999d', 'UTC', memberFields)).toEqual(
      [],
    );
  });

  it('reports relative-date filters as timezone-sensitive', () => {
    // `now` resolves in the user's timezone, so a relative-date clause
    // must wait for timezone resolution just like an absolute date clause.
    expect(hasTimezoneSensitiveMemberFilter('created_at:>=now-7d')).toBe(true);
    expect(hasTimezoneSensitiveMemberFilter('subscriptions.current_period_end:<=now+14d')).toBe(
      true,
    );
    expect(hasTimezoneSensitiveMemberFilter('created_at:>=now-7d+status:paid')).toBe(true);
  });

  it('does not report non-date filters as timezone-sensitive', () => {
    expect(hasTimezoneSensitiveMemberFilter('status:paid')).toBe(false);
    expect(hasTimezoneSensitiveMemberFilter('')).toBe(false);
    expect(hasTimezoneSensitiveMemberFilter(undefined)).toBe(false);
  });
});

describe('isPredicateEnabled', () => {
  const fields = getMemberFields();

  it('returns true for predicates whose operator is declared by the field map', () => {
    expect(
      isPredicateEnabled({ field: 'created_at', operator: 'in-the-last', values: [7] }, fields),
    ).toBe(true);

    expect(isPredicateEnabled({ field: 'status', operator: 'is', values: ['paid'] }, fields)).toBe(
      true,
    );
  });

  it('returns false for a relative operator on a field that does not advertise that direction', () => {
    // `subscriptions.current_period_end` is future-only.
    expect(
      isPredicateEnabled(
        { field: 'subscriptions.current_period_end', operator: 'in-the-last', values: [7] },
        fields,
      ),
    ).toBe(false);
  });

  it('returns false for unknown fields', () => {
    expect(
      isPredicateEnabled(
        { field: 'not_a_real_field', operator: 'is', values: ['anything'] },
        fields,
      ),
    ).toBe(false);
  });
});

describe('member-filter-query - custom fields', () => {
  const cases: Array<{
    field: string;
    operator: string;
    values: [part: string, ...values: string[]];
    nql: string;
  }> = [
    {
      field: 'metafields.custom.company',
      operator: 'is',
      values: ['', 'Ghost'],
      nql: "(metafields.identity:'custom.company'+metafields.value:'Ghost')",
    },
    {
      field: 'metafields.custom.company',
      operator: 'is-not',
      values: ['', 'Ghost'],
      nql: "(metafields.identity:'custom.company'+metafields.value:-'Ghost')",
    },
    // Every custom field value is text, and NQL reads an unquoted number as a number, so a value
    // that looks like a number is still written quoted.
    {
      field: 'metafields.custom.company',
      operator: 'is',
      values: ['', '2025'],
      nql: "(metafields.identity:'custom.company'+metafields.value:'2025')",
    },
    {
      field: 'metafields.custom.company',
      operator: 'contains',
      values: ['', 'host'],
      nql: "(metafields.identity:'custom.company'+metafields.value:~'host')",
    },
    {
      field: 'metafields.custom.company',
      operator: 'does-not-contain',
      values: ['', 'host'],
      nql: "(metafields.identity:'custom.company'+metafields.value:-~'host')",
    },
    {
      field: 'metafields.custom.company',
      operator: 'starts-with',
      values: ['', 'Gh'],
      nql: "(metafields.identity:'custom.company'+metafields.value:~^'Gh')",
    },
    {
      field: 'metafields.custom.company',
      operator: 'ends-with',
      values: ['', 'st'],
      nql: "(metafields.identity:'custom.company'+metafields.value:~$'st')",
    },
    // A value that ends with a literal `$` must survive as contains, not be
    // misread as ends-with when the regex source (`5\$`) is parsed back.
    {
      field: 'metafields.custom.company',
      operator: 'contains',
      values: ['', '5$'],
      nql: "(metafields.identity:'custom.company'+metafields.value:~'5$')",
    },
    {
      field: 'metafields.custom.shipping_address',
      operator: 'is',
      values: ['country', 'GB'],
      nql: "(metafields.identity:'custom.shipping_address.country'+metafields.value:'GB')",
    },
    {
      field: 'metafields.custom.shipping_address',
      operator: 'is-not',
      values: ['country', 'GB'],
      nql: "(metafields.identity:'custom.shipping_address.country'+metafields.value:-'GB')",
    },
    {
      field: 'metafields.custom.phone',
      operator: 'is-set',
      values: ['', ''],
      nql: "metafields.identity:'custom.phone'",
    },
    {
      field: 'metafields.custom.phone',
      operator: 'is-not-set',
      values: ['', ''],
      nql: "metafields.identity:-'custom.phone'",
    },
    // A part picked from a list filters as a set, the way labels do: a list of codes,
    // even one, so it reads back as "is any of" rather than "is".
    {
      field: 'metafields.custom.shipping_address',
      operator: 'is-any',
      values: ['country', 'DE', 'GB'],
      nql: "(metafields.identity:'custom.shipping_address.country'+metafields.value:['DE','GB'])",
    },
    {
      field: 'metafields.custom.shipping_address',
      operator: 'is-any',
      values: ['country', 'GB'],
      nql: "(metafields.identity:'custom.shipping_address.country'+metafields.value:['GB'])",
    },
    {
      field: 'metafields.custom.shipping_address',
      operator: 'is-not-any',
      values: ['country', 'DE', 'GB'],
      nql: "(metafields.identity:'custom.shipping_address.country'+metafields.value:-['DE','GB'])",
    },
    // A part's set / not-set targets its presence via `path`, not the whole field.
    {
      field: 'metafields.custom.shipping_address',
      operator: 'is-set',
      values: ['country', ''],
      nql: "metafields.identity:'custom.shipping_address.country'",
    },
    {
      field: 'metafields.custom.shipping_address',
      operator: 'is-not-set',
      values: ['country', ''],
      nql: "metafields.identity:-'custom.shipping_address.country'",
    },
    // A part of a part: no type has one yet, but an identity can name one.
    {
      field: 'metafields.custom.shipping_address',
      operator: 'is-set',
      values: ['country.code', ''],
      nql: "metafields.identity:'custom.shipping_address.country.code'",
    },
  ];

  it.each(cases)(
    'serializes $field $operator to the expected NQL',
    ({ field, operator, values, nql }) => {
      const serialized = serializeMemberFilters(
        [{ id: 'x', field, operator, values }],
        'UTC',
        memberFields,
      );
      expect(serialized).toBe(nql);
    },
  );

  // A presence pill carries an empty value slot. Switching it to "is any of" leaves that
  // slot in place until a country is picked, and it must not go out as a list of nothing.
  it('sends nothing for "is any of" before a country is picked', () => {
    const serialized = serializeMemberFilters(
      [
        {
          id: 'x',
          field: 'metafields.custom.shipping_address',
          operator: 'is-any',
          values: ['country', ''],
        },
      ],
      'UTC',
      memberFields,
    );
    expect(serialized).toBeUndefined();
  });

  it.each(cases)(
    'parses $field $operator back into the same predicate',
    ({ field, operator, values, nql }) => {
      expect(stripIds(parseMemberFilter(nql, 'UTC', memberFields))).toEqual([
        { field, operator, values },
      ]);
    },
  );

  it.each(cases)(
    'round-trips $field $operator (predicate -> nql -> predicate)',
    ({ field, operator, values }) => {
      const predicate: FilterPredicate = { id: 'x', field, operator, values };
      const nql = serializeMemberFilters([predicate], 'UTC', memberFields);
      expect(stripIds(parseMemberFilter(nql, 'UTC', memberFields))).toEqual([
        { field, operator, values },
      ]);
    },
  );

  it('is enabled for every operator the custom field advertises', () => {
    const fields = getMemberFields();
    for (const { field, operator, values } of cases) {
      expect(isPredicateEnabled({ field, operator, values }, fields)).toBe(true);
    }
  });
});
