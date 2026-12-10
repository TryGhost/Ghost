import { describe, expect, it } from 'vitest';
import {
  addTag,
  canCreateTag,
  isInternalTag,
  normalizeTagName,
  removeTag,
  sameTag,
  rankTags,
  tagKey,
} from './tag-selection';

describe('normalizeTagName', () => {
  it('drops the space around a typed name', () => {
    expect(normalizeTagName('  News  ')).toBe('News');
    expect(normalizeTagName('   ')).toBe('');
  });
});

describe('tagKey', () => {
  it('identifies a saved tag by id and a typed one by its lowercased name', () => {
    expect(tagKey({ id: 't1', name: 'News' })).toBe('t1');
    expect(tagKey({ name: 'News' })).toBe('new:news');
    expect(tagKey({ name: 'NEWS' })).toBe('new:news');
  });
});

describe('sameTag', () => {
  it('separates two tags that share a name but not a slug', () => {
    expect(sameTag({ id: 't1', name: 'News' }, { id: 't2', name: 'News' })).toBe(false);
    expect(sameTag({ id: 't1', name: 'News' }, { id: 't1', name: 'Renamed' })).toBe(true);
  });

  it('falls back to the name when either side was only typed', () => {
    expect(sameTag({ id: 't1', name: 'News' }, { name: 'news' })).toBe(true);
    expect(sameTag({ name: 'News' }, { name: 'Sport' })).toBe(false);
  });
});

describe('isInternalTag', () => {
  it('reads a leading hash as internal before the server says so', () => {
    expect(isInternalTag({ name: '#hidden' })).toBe(true);
    expect(isInternalTag({ name: 'News', visibility: 'internal' })).toBe(true);
    expect(isInternalTag({ name: 'News', visibility: 'public' })).toBe(false);
  });
});

describe('addTag', () => {
  it('appends to the end, which is the order Ghost stores', () => {
    const tags = [{ id: 't1', name: 'News' }];

    expect(addTag(tags, { id: 't2', name: 'Sport' })).toEqual([
      { id: 't1', name: 'News' },
      { id: 't2', name: 'Sport' },
    ]);
  });

  it('takes a second tag of the same name when it is a different tag', () => {
    const tags = [{ id: 't1', name: 'News' }];

    expect(addTag(tags, { id: 't2', name: 'News' })).toEqual([
      { id: 't1', name: 'News' },
      { id: 't2', name: 'News' },
    ]);
  });

  it('refuses the tag it already carries, and a typed name matching one', () => {
    const tags = [{ id: 't1', name: 'News' }];

    expect(addTag(tags, { id: 't1', name: 'News' })).toBe(tags);
    expect(addTag(tags, { name: 'NEWS' })).toBe(tags);
  });

  it('refuses an empty name', () => {
    const tags = [{ id: 't1', name: 'News' }];

    expect(addTag(tags, { name: '' })).toBe(tags);
  });
});

describe('removeTag', () => {
  it('removes one tag and leaves the order of the rest alone', () => {
    const tags = [{ id: 't1', name: 'News' }, { id: 't2', name: 'Sport' }, { name: 'Typed' }];

    expect(removeTag(tags, 't2')).toEqual([{ id: 't1', name: 'News' }, { name: 'Typed' }]);
    expect(removeTag(tags, 'new:typed')).toEqual([
      { id: 't1', name: 'News' },
      { id: 't2', name: 'Sport' },
    ]);
  });
});

describe('rankTags', () => {
  it('files an internal tag under its letters rather than above every name', () => {
    const sorted = rankTags([], [{ name: 'Apple' }, { name: '#Bees' }, { name: 'Cider' }], '');

    expect(sorted.map((tag) => tag.name)).toEqual(['Apple', '#Bees', 'Cider']);
  });

  it('puts the exact name first, then leading names starting with the term, then the rest', () => {
    const ranked = rankTags(
      [{ id: 'b', name: 'Newsletter' }],
      [
        { id: 'a', name: 'ACE Newspaper Awards' },
        { id: 'b', name: 'Newsletter' },
        { id: 'c', name: 'Aldershot News' },
        { id: 'd', name: 'news' },
      ],
      'News',
    );

    expect(ranked.map((tag) => tag.name)).toEqual([
      'news',
      'Newsletter',
      'ACE Newspaper Awards',
      'Aldershot News',
    ]);
  });

  it('keeps a name starting with the term among the rest when the leading tags lack it', () => {
    const ranked = rankTags(
      [
        { id: 'news', name: 'News' },
        { id: 'letter', name: 'Newsletter' },
      ],
      [
        { id: 'a01', name: 'A01 News' },
        { id: 'today', name: 'News Today' },
        { id: 'zeta', name: 'Zeta News' },
      ],
      'news',
    );

    expect(ranked.map((tag) => tag.name)).toEqual([
      'News',
      'Newsletter',
      'A01 News',
      'News Today',
      'Zeta News',
    ]);
  });

  it('leaves a leading tag among the rest once its name no longer starts with the term', () => {
    const ranked = rankTags(
      [{ id: 'newark', name: 'Newark News' }],
      [
        { id: 'alder', name: 'Aldershot News' },
        { id: 'newark', name: 'Newark News' },
        { id: 'news', name: 'News' },
      ],
      'news',
    );

    expect(ranked.map((tag) => tag.name)).toEqual(['News', 'Aldershot News', 'Newark News']);
  });
});

describe('canCreateTag', () => {
  it('offers a term nothing else carries', () => {
    expect(canCreateTag('Culture', [{ id: 't1', name: 'News' }], [])).toBe(true);
  });

  it('refuses a term an offered or selected tag already carries', () => {
    expect(canCreateTag('news', [{ id: 't1', name: 'News' }], [])).toBe(false);
    expect(canCreateTag('news', [], [{ id: 't1', name: 'News' }])).toBe(false);
    expect(canCreateTag('', [], [])).toBe(false);
  });
});
