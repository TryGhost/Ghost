const HASHTAG_NAME_PATTERN = /^[\p{L}\p{M}\p{N}_]+$/u;
const HASHTAG_LETTER_PATTERN = /\p{L}/u;
const MAX_HASHTAG_LENGTH = 255;

// Matches how the server normalizes hashtags, so a name typed or clicked here
// lands on the same feed as one that came back from the API
export function normalizeHashtag(name: string): string {
  return name.normalize('NFKC').toLowerCase();
}

// The server only accepts names of word characters with at least one letter,
// so "#2026" can start a search but isn't a hashtag of its own
export function isValidHashtagName(name: string): boolean {
  const normalized = normalizeHashtag(name);

  return (
    [...normalized].length <= MAX_HASHTAG_LENGTH &&
    HASHTAG_NAME_PATTERN.test(normalized) &&
    HASHTAG_LETTER_PATTERN.test(normalized)
  );
}

// The name is normalized, so "#Ghost" in a post and a search for "ghost" open
// the same route
export function getHashtagPath(name: string): string {
  return `/hashtags/${encodeURIComponent(normalizeHashtag(name.replace(/^#/, '')))}`;
}

// Returns the hashtag name (without the leading "#") when the query reads as a
// hashtag that can be opened, e.g. "#ghost", otherwise null
export function parseHashtagQuery(query: string): string | null {
  const text = query.trim();

  if (!text.startsWith('#') || !isValidHashtagName(text.slice(1))) {
    return null;
  }

  return normalizeHashtag(text.slice(1));
}

// Servers mark hashtag links with rel="tag" or the "hashtag" class:
// - Mastodon and Ghost: <a rel="tag" class="mention hashtag">#<span>foo</span></a>
// - Pleroma/Akkoma: <a rel="tag ugc" class="hashtag" data-tag="foo">#foo</a>
// - Misskey and its forks: <a href="https://misskey.example/tags/foo" rel="tag">#foo</a>
// - Pixelfed: <a class="u-url hashtag" rel="external nofollow noopener">#foo</a>
// The text alone isn't enough, as an ordinary link can read "#33149". The
// marker alone isn't enough either: WordPress marks its category and tag links
// with rel="category tag" and no "#" in the text. The link text has to start
// with "#", and the hashtag name is the text after it
export function getHashtagFromLink(link: Element): string | null {
  const isHashtagLink =
    (link.getAttribute('rel') ?? '').split(/\s+/).includes('tag') ||
    link.classList.contains('hashtag');

  if (!isHashtagLink) {
    return null;
  }

  const text = (link.textContent ?? '').trim();

  if (!text.startsWith('#')) {
    return null;
  }

  const name = text.slice(1);

  return isValidHashtagName(name) ? name : null;
}

// Opens the hashtag feed in-app when a click landed on a hashtag link and
// reports whether it did, so the caller can leave other clicks alone. Clicks
// with a modifier key, e.g. to open the link in a new tab, are left to the
// browser
export function handleHashtagLinkClick(e: MouseEvent, navigate: (to: string) => void): boolean {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
    return false;
  }

  const link = (e.target as Element | null)?.closest('a');
  const hashtag = link ? getHashtagFromLink(link) : null;

  if (!hashtag) {
    return false;
  }

  e.preventDefault();
  e.stopPropagation();
  navigate(getHashtagPath(hashtag));

  return true;
}
