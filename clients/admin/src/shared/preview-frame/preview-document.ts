// What Admin adds to a site page before handing it to the renderer, and how it reads the
// messages the page sends back. The page runs in the same document as the helper below, so it
// can send any message the helper can, and each one is checked as it arrives.

import { z } from 'zod';

export const PREVIEW_MESSAGE_KEY = 'ghostPreview';

// Ghost's own paths on the site, which aren't pages: Admin and its API, the members API, uploaded
// files, and routes that act on a POST. A preview's links to them aren't followed.
const NON_PAGE_SEGMENTS = new Set([
  'ghost',
  'members',
  'content',
  'unsubscribe',
  'webmentions',
  '.well-known',
  '.ghost',
]);

// Scroll positions beyond this are clamped
const MAX_SCROLL = 10_000_000;

// Anything but a finite positive number is the top
const scrollSchema = z
  .number()
  .positive()
  .catch(0)
  .transform((value) => Math.min(Math.round(value), MAX_SCROLL));

export type PreviewOptions = {
  /** The page's own address: the preview's base URL and the origin its links must stay on. */
  pageUrl: string;
  /** Admin's origin, the only one the helper talks to. */
  adminOrigin: string;
  /** Follows links and takes the pointer. Off, the page ignores the pointer. */
  interactive?: boolean;
  /** Where the page starts scrolled to. */
  scrollY?: number;
};

// Runs inside the preview, ahead of the page's own scripts. Written as source rather than a
// function, so no bundler helper can end up referenced from it.
const HELPER_SOURCE = `(function (adminOrigin, options) {
    var KEY = '${PREVIEW_MESSAGE_KEY}';
    // The page's own scripts run later and can replace any of these globals with their own
    var parentWindow = window.parent;
    var URL = window.URL;
    var open = window.open;
    var scrollTo = window.scrollTo;
    var setTimeout = window.setTimeout;
    var clearTimeout = window.clearTimeout;
    var requestAnimationFrame = window.requestAnimationFrame;

    // Where the browser blocks a frame's storage (eg, third-party data turned off), reading it
    // throws, which stops scripts such as Portal's. Give them storage that lasts as
    // long as the preview.
    ['localStorage', 'sessionStorage'].forEach(function (name) {
        try {
            window[name].getItem('');
            return;
        } catch (e) {}
        var items = Object.create(null);
        var methods = {
            getItem: function (key) {
                return String(key) in items ? items[String(key)] : null;
            },
            setItem: function (key, value) {
                items[String(key)] = String(value);
            },
            removeItem: function (key) {
                delete items[String(key)];
            },
            clear: function () {
                Object.keys(items).forEach(function (key) {
                    delete items[key];
                });
            },
            key: function (index) {
                var key = Object.keys(items)[index];
                return key === undefined ? null : key;
            },
            get length() {
                return Object.keys(items).length;
            }
        };
        // Items are properties too, as on the real storage
        var storage = new Proxy(items, {
            get: function (target, key) {
                return key in methods ? methods[key] : target[key];
            },
            set: function (target, key, value) {
                methods.setItem(key, value);
                return true;
            },
            deleteProperty: function (target, key) {
                methods.removeItem(key);
                return true;
            },
            has: function (target, key) {
                return key in methods || key in target;
            }
        });
        try {
            Object.defineProperty(window, name, {configurable: true, enumerable: true, get: function () {
                return storage;
            }});
        } catch (e) {}
    });

    function post(type, data) {
        var message = data || {};
        message[KEY] = 1;
        message.type = type;
        parentWindow.postMessage(message, adminOrigin);
    }

    var page = new URL(options.pageUrl);
    function onSite(address) {
        try {
            return new URL(address, document.baseURI).origin === page.origin;
        } catch (e) {
            return false;
        }
    }

    // A renderer that can't connect to the site (eg, Ghost on a private network) loads none of its
    // stylesheets or scripts. Only the site's own count: files from elsewhere, such as the public
    // apps from a CDN, may still load.
    // What the browser fetches: not a disabled stylesheet, a script of a type it doesn't run (eg,
    // one held back until consent), or a classic script marked nomodule
    function isStylesheet(element) {
        return element.matches('link[rel~="stylesheet"][href]:not([disabled])') && onSite(element.getAttribute('href'));
    }
    function isScript(element) {
        if (!element.matches('script[src]') || !onSite(element.getAttribute('src'))) {
            return false;
        }
        var type = (element.getAttribute('type') || '').trim().toLowerCase();
        if (type === 'module') {
            return true;
        }
        return !element.hasAttribute('nomodule') && (type === '' || /^(?:(?:text|application)\\/(?:x-)?(?:java|ecma)script|text\\/javascript1\\.[0-5]|text\\/(?:jscript|livescript))$/.test(type));
    }
    // Only the elements still in the page at load count, so a file that was removed and tried
    // again counts once. An element counts as failed only at the address that failed, not once
    // it has gone on to another (eg, an onerror fallback), whether that has loaded yet or not.
    function address(element) {
        return element.getAttribute(element.localName === 'link' ? 'href' : 'src');
    }
    var failed = new WeakMap();
    window.addEventListener('error', function (event) {
        if (event.target && event.target.nodeType === 1) {
            failed.set(event.target, address(event.target));
        }
    }, true);
    // An element's load event doesn't reach the window
    document.addEventListener('load', function (event) {
        if (event.target && event.target.nodeType === 1) {
            failed.delete(event.target);
        }
    }, true);
    function count(selector, test, onlyFailed) {
        return Array.prototype.filter.call(document.querySelectorAll(selector), function (element) {
            return test(element) && (!onlyFailed || failed.get(element) === address(element));
        }).length;
    }

    // Firefox can fire load before the frame has its size, when there's nothing to scroll yet.
    // No resize follows, so try again each frame until it has one, at the position Admin last
    // asked for.
    var restoreY = options.scrollY;
    function restoreScroll(framesLeft) {
        scrollTo.call(window, {top: restoreY, left: 0, behavior: 'instant'});
        if (window.innerHeight === 0 && framesLeft > 0) {
            requestAnimationFrame.call(window, function () {
                restoreScroll(framesLeft - 1);
            });
        }
    }

    // After the page's own load handlers, which may lay the page out or reveal its content
    window.addEventListener('load', function () {
        setTimeout.call(window, function () {
            try {
                if (restoreY) {
                    restoreScroll(60);
                }
            } finally {
                post('loaded', {
                    stylesheets: count('link', isStylesheet),
                    failedStylesheets: count('link', isStylesheet, true),
                    scripts: count('script', isScript),
                    failedScripts: count('script', isScript, true)
                });
            }
        }, 0);
    });

    var scrollTimer = null;
    window.addEventListener('scroll', function () {
        clearTimeout.call(window, scrollTimer);
        scrollTimer = setTimeout.call(window, function () {
            post('scroll', {y: window.scrollY});
        }, 150);
    }, {passive: true});

    window.addEventListener('message', function (event) {
        var data = event.data;
        if (event.origin !== adminOrigin || event.source !== parentWindow || !data || data[KEY] !== 1) {
            return;
        }
        if (data.type === 'scroll-to' && typeof data.y === 'number') {
            restoreY = data.y;
            scrollTo.call(window, {top: data.y, left: 0, behavior: 'instant'});
        }
    });

    // Every form submission is cancelled, as it would act on the live site. Ahead of the page's
    // own handlers, so none of them sees one either.
    window.addEventListener('submit', function (event) {
        event.preventDefault();
        event.stopImmediatePropagation();
    }, true);

    function withoutHash(url) {
        return url.href.replace(/#.*$/, '');
    }
    var XLINK = 'http://www.w3.org/1999/xlink';
    // An SVG link may give its address as xlink:href
    function linkHref(element) {
        if (element.hasAttribute('href')) {
            return element.getAttribute('href');
        }
        return element.localName === 'a' ? element.getAttributeNS(XLINK, 'href') : null;
    }
    // Along the event's path rather than from its target, which is the shadow host for a click
    // inside a shadow root
    function eventPath(event) {
        return event.composedPath().filter(function (node) {
            return node.nodeType === 1;
        });
    }
    function findLink(path) {
        for (var i = 0; i < path.length; i++) {
            if ((path[i].localName === 'a' || path[i].localName === 'area') && linkHref(path[i]) !== null) {
                return path[i];
            }
        }
        return null;
    }
    // Against the document's base, as the browser resolves it
    function linkUrl(link) {
        try {
            return new URL(linkHref(link), document.baseURI);
        } catch (e) {
            return null;
        }
    }
    // A link that would open in this frame or above it, by its own target or else the page's
    // base. The sandbox stops the frame navigating anything above it, so those count as this
    // frame. An SVG link's own target isn't a string.
    function opensHere(link) {
        var target = link.getAttribute('target');
        if (target === null) {
            var base = document.querySelector('base[target]');
            target = base ? base.getAttribute('target') : '';
        }
        target = target.toLowerCase();
        return !target || target === '_self' || target === '_top' || target === '_parent';
    }
    // Portal's triggers: an element marked for Portal, or a link to one of its routes on the page
    function isPortalTrigger(path, link) {
        if (path.some(function (element) {
            return element.hasAttribute('data-portal');
        })) {
            return true;
        }
        if (!link || link.localName !== 'a') {
            return false;
        }
        var url = linkUrl(link);
        return Boolean(url && url.origin === page.origin && url.hash.indexOf('#/portal') === 0);
    }

    // Ahead of the page's own handlers, so a link is followed even when the theme's own script
    // cancels its click
    window.addEventListener('click', function (event) {
        var path = eventPath(event);
        var link = findLink(path);
        var portal = isPortalTrigger(path, link);
        if (!link && !portal) {
            return;
        }
        // A preview that doesn't take the pointer follows nothing, even from the keyboard or a
        // script. Portal's triggers would open its popup on the live site.
        if (!options.interactive || portal) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        if (event.button !== 0 || !opensHere(link)) {
            return;
        }
        var url = linkUrl(link);
        if (!url || !/^https?:$/.test(url.protocol)) {
            return;
        }
        event.preventDefault();

        // A click with a modifier key asks for a tab of its own. Which key does depends on the
        // platform, and one the browser doesn't act on would take this frame to the link, off the
        // preview.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || url.origin !== page.origin) {
            open.call(window, url.href, '_blank', 'noopener');
            return;
        }
        if (withoutHash(url) === withoutHash(page)) {
            var id = url.hash.slice(1);
            try {
                id = decodeURIComponent(id);
            } catch (e) {}
            var element = document.getElementById(id);
            if (element) {
                element.scrollIntoView({behavior: 'smooth'});
            }
            return;
        }
        post('navigate', {url: withoutHash(url)});
    }, true);

    // A middle click asks for a tab of its own too. Some browsers would take this frame to the
    // link instead, off the preview, so the helper opens the tab itself.
    window.addEventListener('auxclick', function (event) {
        var link = findLink(eventPath(event));
        if (!options.interactive || event.button !== 1 || !link || !opensHere(link)) {
            return;
        }
        var url = linkUrl(link);
        if (!url || !/^https?:$/.test(url.protocol)) {
            return;
        }
        event.preventDefault();
        open.call(window, url.href, '_blank', 'noopener');
    }, true);
})`;

/** A site page's html, ready for the renderer: its base URL, the helper, and pointer handling. */
export function preparePreviewDocument(html: string, options: PreviewOptions): string {
  // The page runs at the renderer's address, so its links and files resolve against a base. A
  // base of the page's own, wherever it sits, is resolved against the page's address, as it would
  // be on the site.
  const pageBase = new DOMParser()
    .parseFromString(html, 'text/html')
    .querySelector('base[href]')
    ?.getAttribute('href');
  let baseUrl = options.pageUrl;
  if (pageBase) {
    try {
      const resolved = new URL(pageBase, options.pageUrl);
      // The browser ignores a base such as `data:` too, and falls back to the page's address
      if (/^https?:$/.test(resolved.protocol)) {
        baseUrl = resolved.href;
      }
    } catch {
      // A base the browser couldn't use either
    }
  }

  const helperOptions = {
    pageUrl: options.pageUrl,
    interactive: Boolean(options.interactive),
    scrollY: scrollSchema.parse(options.scrollY ?? 0),
  };
  const added =
    `<base href="${escapeAttribute(baseUrl)}">` +
    `<script>${HELPER_SOURCE}(${toScriptValue(options.adminOrigin)}, ${toScriptValue(helperOptions)});</script>` +
    (options.interactive
      ? ''
      : '<style>*, *::before, *::after { pointer-events: none !important; }</style>');

  // First in the head, so the first base with an href is Admin's and the helper runs before the
  // page's own scripts. Spliced into the page as it is, rather than parsed and written out again,
  // which would change what `<noscript>` holds and drop a page out of quirks mode. A leading byte
  // order mark goes, as decoding the page's bytes would have dropped it.
  const page = html.charCodeAt(0) === 0xfeff ? html.slice(1) : html;
  const at = insertionPoint(page);
  return page.slice(0, at) + added + page.slice(at);
}

// What HTML counts as whitespace, narrower than `\s`: the parser reads a no-break space as text
const WHITESPACE = '\\t\\n\\f\\r ';
const DOCTYPE = /<!doctype[^>]*>/iy;
// A start tag, with its attributes, quoted or not
const tag = (name: string) =>
  new RegExp(
    `<${name}(?:[${WHITESPACE}]+[^${WHITESPACE}"'>/=]+(?:[${WHITESPACE}]*=[${WHITESPACE}]*(?:"[^"]*"|'[^']*'|[^${WHITESPACE}"'=<>\`]+))?)*[${WHITESPACE}]*/?>`,
    'iy',
  );
const SPACE = new RegExp(`[${WHITESPACE}]`);
// A comment ends at the first `-->` or `--!>` after its `<!--`, except that `<!-->` and `<!--->`
// are whole comments
const COMMENT_END = /--!?>/g;
const HTML_TAG = tag('html');
const HEAD_TAG = tag('head');

/**
 * Where Admin's elements go: after the page's doctype and its own `<html>` and `<head>` tags,
 * where it has them, so their attributes stay theirs, past any comments or `<?xml …?>` between
 * them. Scanned piece by piece: one pattern for all of it could take exponential time over a page
 * of many comments.
 */
function insertionPoint(html: string): number {
  let index = 0;
  const skipComments = () => {
    for (;;) {
      while (index < html.length && SPACE.test(html[index])) {
        index += 1;
      }
      let end = -1;
      if (html.startsWith('<!-->', index)) {
        end = index + 5;
      } else if (html.startsWith('<!--->', index)) {
        end = index + 6;
      } else if (html.startsWith('<!--', index)) {
        COMMENT_END.lastIndex = index + 4;
        const match = COMMENT_END.exec(html);
        end = match ? match.index + match[0].length : -1;
      } else if (/^<(?:\?|!(?!doctype))/i.test(html.slice(index, index + 9))) {
        // `<?xml …?>` or another `<!…>`, which the parser reads as comments
        end = html.indexOf('>', index + 2);
        end = end === -1 ? end : end + 1;
      } else {
        return true;
      }
      if (end === -1) {
        return false;
      }
      index = end;
    }
  };
  const take = (pattern: RegExp) => {
    pattern.lastIndex = index;
    if (pattern.exec(html)) {
      index = pattern.lastIndex;
      return true;
    }
    return false;
  };

  let at = 0;
  for (const pattern of [DOCTYPE, HTML_TAG, HEAD_TAG]) {
    if (!skipComments()) {
      break;
    }
    if (take(pattern)) {
      at = index;
    }
  }
  return at;
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** JSON that can't close the script element it's written into. */
function toScriptValue(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/**
 * A site page Admin may preview next: on the site's origin and under the site, and not one of
 * Ghost's own paths.
 */
export function getPreviewableUrl(value: unknown, siteUrl: string): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  let url: URL;
  let site: URL;
  try {
    url = new URL(value);
    site = new URL(siteUrl);
  } catch {
    return null;
  }

  if (
    !/^https?:$/.test(url.protocol) ||
    url.origin !== site.origin ||
    url.username ||
    url.password
  ) {
    return null;
  }

  const sitePath = site.pathname.endsWith('/') ? site.pathname : `${site.pathname}/`;
  let path = url.pathname;
  if (`${path}/` === sitePath) {
    path = sitePath;
  } else if (!path.endsWith('/') && !path.includes('.')) {
    path = `${path}/`;
  }
  if (!path.startsWith(sitePath)) {
    return null;
  }

  // An empty segment, or one that decodes to a slash, could resolve to Ghost's own paths where a
  // server merges slashes (eg, `//ghost/api/`). Only the last segment may be empty, after the
  // trailing slash. The first segment is checked even when it's the last, eg, `/.ghost`.
  const segments = path.slice(sitePath.length).split('/').map(decodeSegment);
  if (
    segments.some(
      (segment, index) => (segment === '' && index < segments.length - 1) || /[/\\]/.test(segment),
    )
  ) {
    return null;
  }
  if (NON_PAGE_SEGMENTS.has(segments[0].toLowerCase())) {
    return null;
  }

  url.hash = '';
  return url.href;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

// A count that isn't a positive integer is taken as none
const countSchema = z
  .number()
  .refine((value) => Number.isInteger(value) && value > 0)
  .catch(0);

// The helper marks each message with the key, which the message read leaves out
const marked = { [PREVIEW_MESSAGE_KEY]: z.literal(1) };

function withoutMark<T extends { [PREVIEW_MESSAGE_KEY]: 1 }>({
  [PREVIEW_MESSAGE_KEY]: _mark,
  ...message
}: T) {
  return message;
}

function previewMessageSchema(siteUrl: string) {
  return z.discriminatedUnion('type', [
    z
      .object({
        ...marked,
        type: z.literal('loaded'),
        stylesheets: countSchema,
        failedStylesheets: countSchema,
        scripts: countSchema,
        failedScripts: countSchema,
      })
      .transform(withoutMark),
    z.object({ ...marked, type: z.literal('scroll'), y: scrollSchema }).transform(withoutMark),
    z
      .object({
        ...marked,
        type: z.literal('navigate'),
        url: z.string().transform((url, ctx) => {
          const previewable = getPreviewableUrl(url, siteUrl);
          if (previewable === null) {
            ctx.issues.push({ code: 'custom', message: 'Not a page of the site', input: url });
            return z.NEVER;
          }
          return previewable;
        }),
      })
      .transform(withoutMark),
  ]);
}

export type PreviewMessage = z.output<ReturnType<typeof previewMessageSchema>>;

/**
 * The preview's message, or null when it isn't one: from another window or origin, or not
 * shaped as the helper sends it. `navigate` URLs are checked against the site.
 */
export function readPreviewMessage(
  event: MessageEvent,
  expected: { source: Window | null | undefined; origin: string; siteUrl: string },
): PreviewMessage | null {
  if (!expected.source || event.source !== expected.source || event.origin !== expected.origin) {
    return null;
  }

  const message = previewMessageSchema(expected.siteUrl).safeParse(event.data);
  return message.success ? message.data : null;
}

export type PreviewCommand = { type: 'scroll-to'; y: number };

export function toPreviewCommand(command: PreviewCommand): Record<string, unknown> {
  return { ...command, [PREVIEW_MESSAGE_KEY]: 1 };
}
