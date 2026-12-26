import type { Comment, Member, TranslationFunction } from '../app-context';
import type { MouseEvent } from 'react';

// Canonical source for comment permalink hash format
export const COMMENT_HASH_PREFIX = 'ghost-comments-';

// Fragment-only on purpose: the browser resolves these against the live page
// URL, keeping thread navigation a reload-free hashchange even after the page
// URL changes (e.g. Portal scrubbing auth params via history.replaceState).
export function buildCommentPermalink(commentId: string): string {
  return `#${COMMENT_HASH_PREFIX}${commentId}`;
}

// Absolute link for sharing outside the page. Drops the query string so
// member-specific params (e.g. from newsletter links) aren't passed along.
export function buildCommentShareUrl(commentId: string, pageUrl: string): string {
  const url = new URL(pageUrl);
  url.search = '';
  url.hash = buildCommentPermalink(commentId);
  return url.toString();
}

export function buildCommentsRootPermalink(): string {
  return '#ghost-comments';
}

// A link in the comments frame can't navigate the site page when the site sits in a
// sandboxed frame, so a plain click navigates from the site page itself
export function openInSitePage(event: MouseEvent<HTMLAnchorElement>) {
  const href = event.currentTarget.getAttribute('href');
  if (
    !href ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  window.location.href = href;
}

export function parseCommentIdFromHash(hash: string): string | null {
  const regex = new RegExp(`^#${COMMENT_HASH_PREFIX}([a-f0-9]+)$`, 'i');
  const match = hash.match(regex);
  return match ? match[1] : null;
}

export function flattenComments(comments: Comment[]): Comment[] {
  return comments.flatMap((comment) => [comment, ...(comment.replies || [])]);
}

export const MOBILE_MAX_THREAD_DEPTH = 3;
export const DESKTOP_MAX_THREAD_DEPTH = 4;
// Note, this should be the same as breakpoint defined in Tailwind config
export const MOBILE_BREAKPOINT = 480;

export function findCommentById(comments: Comment[], id: string): Comment | undefined {
  return (
    comments.find((comment) => comment?.id === id) ||
    comments.flatMap((comment) => comment.replies || []).find((reply) => reply?.id === id)
  );
}

export function formatNumber(number: number): string {
  if (number !== 0 && !number) {
    return '';
  }

  // Adds in commas for separators
  return number.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatRelativeTime(dateString: string, t: TranslationFunction): string {
  const date = new Date(dateString);
  const now = new Date();

  // Handle invalid dates
  if (isNaN(date.getTime())) {
    return t('Just now');
  }

  // Up to an hour ago, show relative time
  const secondsDiff = Math.round((now.getTime() - date.getTime()) / 1000);
  if (secondsDiff < 60) {
    return t('Just now');
  }

  const minutesDiff = Math.round(secondsDiff / 60);
  if (minutesDiff === 1) {
    return t('One min ago');
  }

  if (minutesDiff < 60) {
    return t('{amount} mins ago', { amount: minutesDiff });
  }

  const hoursDiff = Math.round(minutesDiff / 60);
  if (hoursDiff === 1) {
    return t('One hour ago');
  }

  // Compare local calendar days using UTC ordinals to avoid DST-length days.
  const dateLocalDay = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const nowLocalDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const dayDiff = Math.floor((nowLocalDay - dateLocalDay) / (1000 * 60 * 60 * 24));

  if (dayDiff === 1) {
    return t('Yesterday');
  }

  if (dayDiff > 1) {
    const day = date.getDate();
    const month = date.toLocaleString('en-us', { month: 'short' });

    // If it's from a different year, include the year
    if (date.getFullYear() !== now.getFullYear()) {
      return `${day} ${month} ${date.getFullYear()}`;
    }
    // If it's from this year but not today/yesterday, show date without year
    return `${day} ${month}`;
  }

  // We're not older than yesterday, so show relative hours
  return t('{amount} hrs ago', { amount: hoursDiff });
}

export function formatExplicitTime(dateString: string): string {
  const date = new Date(dateString);

  const day = date.toLocaleDateString('en-us', { day: '2-digit' }); // eg. 01
  const month = date.toLocaleString('en-us', { month: 'short' }); // eg. Jan
  const year = date.getFullYear(); // eg. 2022
  const hour = (date.getHours() < 10 ? '0' : '') + date.getHours(); // eg. 02
  const minute = (date.getMinutes() < 10 ? '0' : '') + date.getMinutes(); // eg. 09

  return `${day} ${month} ${year} ${hour}:${minute}`;
}

export function getInitials(name: string): string {
  if (!name) {
    return '';
  }
  const parts = name.split(' ');

  if (parts.length === 0) {
    return '';
  }

  if (parts.length === 1) {
    return parts[0].substring(0, 1).toLocaleUpperCase();
  }

  return (
    parts[0].substring(0, 1).toLocaleUpperCase() +
    parts[parts.length - 1].substring(0, 1).toLocaleUpperCase()
  );
}

export function getMemberName(member: Member | null, t: TranslationFunction) {
  if (!member) {
    return t('Deleted member');
  }

  if (!member.name) {
    return t('Anonymous');
  }

  return member.name;
}

export function getMemberNameFromComment(comment: Comment, t: TranslationFunction) {
  return getMemberName(comment.member, t);
}

export function getMemberInitialsFromComment(comment: Comment, t: TranslationFunction) {
  return getInitials(getMemberName(comment.member, t));
}

// Rudimentary check for screen width
// Note, this should be the same as breakpoint defined in Tailwind config
export function isMobile() {
  return (
    Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0) < MOBILE_BREAKPOINT
  );
}

export function isCommentPublished(comment: Comment) {
  return comment.status === 'published';
}

/**
 * Returns the y scroll position (top) of the main window of a given element that is in one or multiple stacked iframes
 */
export const getScrollToPosition = (element: HTMLElement) => {
  let yOffset = 0;

  // Because we are working in an iframe, we need to resolve the position inside this iframe to the position in the top window
  // Get the window of the element, not the window (which is the top window)
  let currentWindow: Window | null = element.ownerDocument.defaultView;

  // Loop all iframe parents (if we have multiple)
  while (currentWindow && currentWindow !== window) {
    const currentParentWindow = currentWindow.parent;
    for (let idx = 0; idx < currentParentWindow.frames.length; idx++) {
      if (currentParentWindow.frames[idx] === currentWindow) {
        for (const frameElement of currentParentWindow.document.getElementsByTagName('iframe')) {
          if (frameElement.contentWindow === currentWindow) {
            const rect = frameElement.getBoundingClientRect();
            yOffset += rect.top + currentWindow.pageYOffset;
          }
        }
        currentWindow = currentParentWindow;
        break;
      }
    }
  }

  const y = element.getBoundingClientRect().top + window.pageYOffset + yOffset;
  return y;
};

const getCenterScrollPosition = (element: HTMLElement) => {
  const yMin = getScrollToPosition(element);
  const yMax = yMin + element.offsetHeight;
  const yCenter = (yMin + yMax) / 2;

  return yCenter - window.innerHeight / 2;
};

/**
 * Scroll to an element that is in an iframe, only if it is outside the current viewport
 */
export const scrollToElement = (element: HTMLElement) => {
  // Is the form already in view?
  const elementHeight = element.offsetHeight;

  // Start y position of the form
  const yMin = getScrollToPosition(element);

  // Y position of the end of the form
  const yMax = yMin + elementHeight;

  // Trigger scrolling when yMin and yMax is closer than this to the border of the viewport
  const offset = 64;

  const viewportHeight = window.innerHeight;
  const viewPortYMin = window.scrollY;
  const viewPortYMax = viewPortYMin + viewportHeight;

  if (yMin - offset < viewPortYMin || yMax + offset > viewPortYMax) {
    // Center the form in the viewport
    window.scrollTo({
      top: getCenterScrollPosition(element),
      left: 0,
      behavior: 'smooth',
    });
  }
};

export const scrollToElementInstantly = (element: HTMLElement) => {
  window.scrollTo({
    top: getCenterScrollPosition(element),
    left: 0,
    behavior: 'auto',
  });
};

export function getCommentInReplyToSnippet(comment: { html?: string | null }): string {
  const html = comment.html ?? '';

  // It would be nicer to use DOMParser here so we can use `innerText` instead
  // of `textContent` to have a more native "visible content" implementation.
  // However, we can't test that because JSDOM doesn't support `innerText`
  const tempDiv = document.createElement('div');
  tempDiv.innerHTML = html;

  // Strip non-visible elements (rough innerText proxy)
  tempDiv
    .querySelectorAll('script, style, link, meta, noscript, title')
    .forEach((el) => el.remove());

  // Remove blockquotes to avoid showing content that was quoted from a previous comment,
  // we want the snippet to contain unique content from the comment being replied to
  tempDiv.querySelectorAll('blockquote').forEach((el) => el.remove());

  let text = tempDiv.textContent || '';

  text = text.replace(/\s+/g, ' ');
  text = text.trim();

  return text.substring(0, 100);
}
