import { afterEach, describe, expect, it } from 'vitest';
import { page as browserPage, server } from 'vitest/browser';
import { fakeFrameOrigin, tabCount, watchConsole } from '@test-utils/acceptance';
import stylesheetUrl from '@/element-styles.css?url';
import { PREVIEW_MESSAGE_KEY, preparePreviewDocument, toPreviewCommand } from './preview-document';
import { RENDERER_SANDBOX } from './renderer';

// The helper runs in a real browser here, in a frame on the test's own origin, which stands in
// for the renderer: what it reports to its parent is what Admin would hear. The site is at an
// address nothing answers on, as a Ghost on a private network is to the renderer.

const SITE = 'http://127.0.0.1:1';

type Message = Record<string, unknown> & { type: string };

const frames: HTMLIFrameElement[] = [];
let listeners = new AbortController();
afterEach(() => {
  frames.splice(0).forEach((frame) => frame.remove());
  listeners.abort();
  listeners = new AbortController();
});

function load(
  html: string,
  options: {
    interactive?: boolean;
    linksInNewTab?: boolean;
    withoutScripts?: boolean;
    reportHeight?: boolean;
    site?: string;
    pagePath?: string;
    adminOrigin?: string;
    scrollY?: number;
    sandbox?: string;
    /** A script run ahead of the helper, standing in for the browser's own globals */
    before?: string;
    style?: string;
    /** Where the frame goes, whose window is then the helper's parent */
    container?: HTMLElement;
  } = {},
) {
  const messages: Message[] = [];
  const frame = document.createElement('iframe');
  frames.push(frame);
  const container = options.container ?? document.body;
  container.ownerDocument.defaultView!.addEventListener(
    'message',
    (event) => {
      const data = event.data as Message | null;
      if (event.source === frame.contentWindow && data?.[PREVIEW_MESSAGE_KEY] === 1) {
        messages.push(data);
      }
    },
    { signal: listeners.signal },
  );
  if (options.sandbox !== undefined) {
    frame.setAttribute('sandbox', options.sandbox);
  }
  if (options.style !== undefined) {
    frame.setAttribute('style', options.style);
  }
  const prepared = preparePreviewDocument(html, {
    pageUrl: `${options.site ?? SITE}${options.pagePath ?? '/about/'}`,
    adminOrigin: options.adminOrigin ?? location.origin,
    interactive: options.interactive,
    linksInNewTab: options.linksInNewTab,
    withoutScripts: options.withoutScripts,
    reportHeight: options.reportHeight,
    scrollY: options.scrollY,
  });
  const at = prepared.indexOf('<base ');
  // With the helper's nonce, where the page runs none of its own scripts
  const nonce = /<script( nonce="[^"]+")>/.exec(prepared)?.[1] ?? '';
  frame.srcdoc = options.before
    ? `${prepared.slice(0, at)}<script${nonce}>${options.before}</script>${prepared.slice(at)}`
    : prepared;
  const frameLoaded = new Promise((resolve) => {
    frame.addEventListener('load', resolve, { once: true });
  });
  container.append(frame);
  const loaded = () => messages.find((message) => message.type === 'loaded');
  return { frame, messages, loaded, frameLoaded };
}

function wait(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function click(frame: HTMLIFrameElement, id: string, init: MouseEventInit = {}) {
  return frame
    .contentDocument!.getElementById(id)!
    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
}

const navigations = (messages: Message[]) =>
  messages.filter((message) => message.type === 'navigate').map((message) => message.url);

const heights = (messages: Message[]) =>
  messages.filter((message) => message.type === 'height').map((message) => message.height);

// Stands in for the browser's window.open, which the helper takes before the page's scripts run
const RECORD_OPENED =
  'window.opened = []; window.open = function (url) { window.opened.push(url); return null; };';
// As RECORD_OPENED, with the window each address opens in. After the helper, each click is
// recorded as cancelled or not, then cancelled, so the browser follows no link.
const RECORD_OPENED_WITH_TARGET = `window.opened = [];
  window.open = function (url, target) { window.opened.push([url, target]); return null; };
  window.cancelled = [];
  window.addEventListener('click', function (event) {
    window.cancelled.push(event.defaultPrevented);
    event.preventDefault();
  });`;
const opened = (frame: HTMLIFrameElement) =>
  (frame.contentWindow as Window & { opened?: unknown[] }).opened;

describe('the preview helper', () => {
  it.each([
    [
      'a no-break space before its html tag',
      '<!doctype html>\u00a0<html><head><script id="page">window.page = true;</script></head><body></body></html>',
    ],
    [
      'a comment closed with --!> followed by a script',
      '<!doctype html><!-- a --!><script id="page">window.page = true;</script><!-- b --><html><head></head><body></body></html>',
    ],
  ])('is first in the head of a page with %s', async (_description, page) => {
    const { frame, loaded } = load(page);
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    const doc = frame.contentDocument!;
    const helper = Array.from(doc.scripts).find((script) =>
      script.textContent?.includes(`var KEY = '${PREVIEW_MESSAGE_KEY}'`),
    );
    expect(helper?.parentElement).toBe(doc.head);
    expect(doc.scripts[0]).toBe(helper);
    expect(doc.getElementById('page')).not.toBeNull();
  });

  it("counts only the site's own stylesheets and scripts that the browser loads", async () => {
    const { loaded } = load(`<!doctype html><html><head>
      <link rel="stylesheet" href="/assets/screen.css">
      <link rel="stylesheet" href="/assets/print.css" disabled>
      <script src="/assets/site.js"></script>
      <script nomodule src="/assets/legacy.js"></script>
      <script type="text/plain" src="/assets/after-consent.js"></script>
      <script type="module" src="/assets/module.js"></script>
      <script type="text/javascript1.5" src="/assets/legacy-type.js"></script>
      <script src="${location.origin}/cdn/portal.min.js"></script>
      </head><body></body></html>`);

    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    expect(loaded()).toMatchObject({
      stylesheets: 1,
      failedStylesheets: 1,
      scripts: 3,
      failedScripts: 3,
    });
  });

  it('counts a file that failed, was removed and tried again only as the one left', async () => {
    const { loaded } = load(`<!doctype html><html><head>
      <link rel="stylesheet" href="/assets/retried.css?attempt=1" onerror="this.remove()">
      <link rel="stylesheet" href="/assets/retried.css?attempt=2" onerror="this.remove()">
      <link rel="stylesheet" href="/assets/retried.css?attempt=3">
      </head><body></body></html>`);

    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    expect(loaded()).toMatchObject({ stylesheets: 1, failedStylesheets: 1 });
  });

  it('stops counting a stylesheet as failed once it goes on to another address', async () => {
    const { loaded } = load(
      `<!doctype html><html><head>
      <link rel="stylesheet" href="${SITE}/assets/screen.css" onerror="this.onerror = null; this.href = '${stylesheetUrl}'">
      </head><body></body></html>`,
      { site: location.origin },
    );

    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    expect(loaded()).toMatchObject({ stylesheets: 1, failedStylesheets: 0 });
  });

  it('keeps working when the page replaces the globals it uses', async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><body>
        <a id="next" href="/next/">Next</a>
        <div style="height: 5000px"></div>
        <script>
          var parent = null;
          var URL = null;
          function open() {}
          function scrollTo() {}
        </script>
      </body></html>`,
      { interactive: true, before: RECORD_OPENED },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    click(frame, 'next');
    click(frame, 'next', { ctrlKey: true });
    frame.contentWindow!.postMessage(toPreviewCommand({ type: 'scroll-to', y: 300 }), '*');

    await expect.poll(() => navigations(messages)).toEqual([`${SITE}/next/`]);
    expect(opened(frame)).toEqual([`${SITE}/next/`]);
    await expect.poll(() => frame.contentWindow!.scrollY).toBe(300);
  });

  it("restores the scroll position after the page's own load handlers", async () => {
    const { frame, loaded } = load(
      `<!doctype html><html><body>
        <div id="content" style="height: 10px"></div>
        <script>
          window.addEventListener('load', function () {
            document.getElementById('content').style.height = '5000px';
          });
        </script>
      </body></html>`,
      { scrollY: 1000 },
    );

    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    expect(frame.contentWindow!.scrollY).toBe(1000);
  });

  it('scrolls a page that scrolls smoothly straight to the position', async () => {
    const { frame, loaded } = load(
      `<!doctype html><html><head><style>html { scroll-behavior: smooth; }</style></head><body>
        <div style="height: 5000px"></div>
        <script>
          window.positions = [];
          window.addEventListener('scroll', function () { window.positions.push(window.scrollY); });
        </script>
      </body></html>`,
      { scrollY: 1000 },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    const positions = () => (frame.contentWindow as Window & { positions: number[] }).positions;

    await expect.poll(positions).toEqual([1000]);
    frame.contentWindow!.postMessage(toPreviewCommand({ type: 'scroll-to', y: 300 }), '*');
    await expect.poll(positions).toEqual([1000, 300]);
  });

  it('reports that the page loaded when restoring its scroll position fails', async () => {
    const { loaded } = load(
      `<!doctype html><html><body>
        <div style="height: 5000px"></div>
        <script>
          Object.defineProperty(window, 'innerHeight', {get: function () { throw new Error('innerHeight'); }});
        </script>
      </body></html>`,
      { scrollY: 1000 },
    );

    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
  });

  it('keeps a position Admin asks for while it waits for the frame to have a size', async () => {
    // The frame's animation frames run only when the test runs them, as a browser may hold them
    // back in a frame with no size
    const { frame, loaded } = load(
      '<!doctype html><html><body><div style="height: 5000px"></div></body></html>',
      {
        scrollY: 1000,
        style: 'height: 0',
        before:
          'window.heldFrames = []; window.requestAnimationFrame = function (callback) { return window.heldFrames.push(callback); };',
      },
    );
    const runAnimationFrames = () => {
      const held = (frame.contentWindow as Window & { heldFrames: FrameRequestCallback[] })
        .heldFrames;
      const callbacks = held.splice(0);
      callbacks.forEach((callback) => callback(performance.now()));
      return callbacks.length;
    };
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    frame.contentWindow!.postMessage(toPreviewCommand({ type: 'scroll-to', y: 300 }), '*');
    await expect.poll(() => frame.contentWindow!.scrollY).toBe(300);
    frame.style.height = '150px';
    await expect.poll(() => frame.contentWindow!.innerHeight).toBeGreaterThan(0);

    // The helper is still waiting for the frame to have a size
    expect(runAnimationFrames()).toBe(1);
    expect(frame.contentWindow!.scrollY).toBe(300);
  });

  it("follows links as the page's own base resolves them, SVG links and links to the top too", async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><head><base href="/blog/"></head><body>
        <a id="relative" href="post/">Post</a>
        <a id="top" href="/top/" target="_top">Top</a>
        <svg><a id="svg" href="/svg/"><rect width="10" height="10"></rect></a></svg>
      </body></html>`,
      { interactive: true },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    const doc = frame.contentDocument!;
    for (const id of ['relative', 'top', 'svg']) {
      doc
        .getElementById(id)!
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    }

    await expect
      .poll(() =>
        messages.filter((message) => message.type === 'navigate').map((message) => message.url),
      )
      .toEqual([`${SITE}/blog/post/`, `${SITE}/top/`, `${SITE}/svg/`]);
  });

  it('takes no base from inside a <noscript>', async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><head><noscript><base href="/noscript/"></noscript></head><body>
        <a id="relative" href="post/">Post</a>
      </body></html>`,
      { interactive: true },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    click(frame, 'relative');

    await expect.poll(() => navigations(messages)).toEqual([`${SITE}/about/post/`]);
  });

  it('follows SVG links written with xlink:href, and links inside a shadow root', async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><body>
        <svg><a id="xlink" xlink:href="/xlink/"><rect width="10" height="10"></rect></a></svg>
        <div id="host"></div>
        <script>
          document.getElementById('host').attachShadow({mode: 'open'}).innerHTML =
            '<a href="/shadow/"><span id="shadow-label">Shadow</span></a>';
        </script>
      </body></html>`,
      { interactive: true },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    click(frame, 'xlink');
    frame
      .contentDocument!.getElementById('host')!
      .shadowRoot!.getElementById('shadow-label')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));

    await expect
      .poll(() =>
        messages.filter((message) => message.type === 'navigate').map((message) => message.url),
      )
      .toEqual([`${SITE}/xlink/`, `${SITE}/shadow/`]);
  });

  it("follows a link whose click the page's own script cancels", async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><body>
        <a id="handled" href="/handled/">Handled</a>
        <script>
          window.addEventListener('click', function (event) { event.preventDefault(); }, true);
          document.getElementById('handled').addEventListener('click', function (event) { event.preventDefault(); });
        </script>
      </body></html>`,
      { interactive: true },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    click(frame, 'handled');

    await expect
      .poll(() =>
        messages.filter((message) => message.type === 'navigate').map((message) => message.url),
      )
      .toEqual([`${SITE}/handled/`]);
  });

  it("leaves links that open a new window to the browser, by their own target or the page's base", async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><head><base target="_BLANK"></head><body>
        <a id="inherits" href="/inherits/">Inherits</a>
        <a id="self" href="/self/" target="_SELF">Self</a>
        <a id="top" href="/top/" target="_Top">Top</a>
        <script>
          window.addEventListener('click', function (event) { event.preventDefault(); });
        </script>
      </body></html>`,
      { interactive: true },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    for (const id of ['inherits', 'self', 'top']) {
      click(frame, id);
    }

    await expect
      .poll(() =>
        messages.filter((message) => message.type === 'navigate').map((message) => message.url),
      )
      .toEqual([`${SITE}/self/`, `${SITE}/top/`]);
  });

  it('opens a link in a tab of its own on a middle click, leaving the frame where it is', async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><body>
        <a id="next" href="/next/">Next</a>
        <a id="blank" href="/blank/" target="_blank">Blank</a>
      </body></html>`,
      { interactive: true, before: RECORD_OPENED },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    const middleClick = (id: string) =>
      frame
        .contentDocument!.getElementById(id)!
        .dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));

    // The helper cancels the browser's own handling of the first, and leaves the second to it
    expect(middleClick('next')).toBe(false);
    expect(middleClick('blank')).toBe(true);
    await wait(100);

    expect(opened(frame)).toEqual([`${SITE}/next/`]);
    expect(messages.some((message) => message.type === 'navigate')).toBe(false);
  });

  it('scrolls to a place in the page that a link goes to, by name or to the top', async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><body style="margin: 0">
        <div style="height: 1000px">
          <a id="to-named" href="#named">Named</a>
          <a id="to-top" href="#top">Top</a>
        </div>
        <a name="named" style="display: block; height: 2000px"></a>
      </body></html>`,
      { interactive: true, style: 'height: 200px' },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    const win = frame.contentWindow!;

    click(frame, 'to-named');
    await expect.poll(() => Math.round(win.scrollY)).toBe(1000);
    click(frame, 'to-top');
    await expect.poll(() => Math.round(win.scrollY)).toBe(0);
    expect(navigations(messages)).toEqual([]);
  });

  it('opens a link to another site in a tab of its own on a plain click', async () => {
    const { frame, messages, loaded } = load(
      '<!doctype html><html><body><a id="other" href="https://example.com/page/">Other</a></body></html>',
      { interactive: true, before: RECORD_OPENED },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    expect(click(frame, 'other')).toBe(false);
    await wait(100);

    expect(opened(frame)).toEqual(['https://example.com/page/']);
    expect(navigations(messages)).toEqual([]);
  });

  it("keeps Portal's triggers inert, before the page's own handlers", async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><body>
        <a id="signup" href="#/portal/signup">Sign up</a>
        <button id="signin" data-portal="signin"><span id="signin-label">Sign in</span></button>
        <div id="host"></div>
        <script>
          document.getElementById('host').attachShadow({mode: 'open'}).innerHTML =
            '<button data-portal="account"><span id="account-label">Account</span></button>';
          document.addEventListener('click', function () { window.portalClicks = (window.portalClicks || 0) + 1; });
        </script>
      </body></html>`,
      { interactive: true },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    expect(click(frame, 'signup')).toBe(false);
    expect(click(frame, 'signin-label')).toBe(false);
    expect(
      frame
        .contentDocument!.getElementById('host')!
        .shadowRoot!.getElementById('account-label')!
        .dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }),
        ),
    ).toBe(false);

    expect(
      (frame.contentWindow as Window & { portalClicks?: number }).portalClicks,
    ).toBeUndefined();
    expect(messages.some((message) => message.type === 'navigate')).toBe(false);
  });

  it("keeps a Portal trigger inert when it's a form with controls named nodeType and localName", async () => {
    const { frame, loaded } = load(
      `<!doctype html><html><body>
        <form data-portal="signup">
          <input name="nodeType"><input name="localName">
          <button id="join" type="button">Join</button>
        </form>
      </body></html>`,
      { interactive: true },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    expect(click(frame, 'join')).toBe(false);
  });

  it('gives a page whose storage the browser blocks storage that works as the real one does', async () => {
    // A sandboxed frame without its own origin can't use the browser's storage
    const { messages } = load(
      `<!doctype html><html><body>
        <script>
          var storage = window.localStorage;
          storage.theme = 'dark';
          storage.setItem('', 'empty');
          storage.setItem('count', 1);
          var result = {
            theme: storage.getItem('theme'),
            count: storage.count,
            keys: Object.keys(storage),
            emptyKey: storage.key(1),
            length: storage.length,
            has: 'theme' in storage,
          };
          delete storage.theme;
          storage.removeItem('count');
          result.afterRemoving = [storage.getItem('theme'), storage.length];
          storage.clear();
          result.afterClearing = Object.keys(storage);
          result['${PREVIEW_MESSAGE_KEY}'] = 1;
          result.type = 'storage';
          parent.postMessage(result, '*');
        </script>
      </body></html>`,
      { sandbox: 'allow-scripts' },
    );

    await expect
      .poll(() => messages.find((message) => message.type === 'storage'))
      .toMatchObject({
        theme: 'dark',
        count: '1',
        keys: ['theme', '', 'count'],
        emptyKey: '',
        length: 3,
        has: true,
        afterRemoving: [null, 1],
        afterClearing: [],
      });
  });

  it("takes commands only from its parent, Admin's window, on Admin's origin", async () => {
    const page = `<!doctype html><html><body>
      <iframe id="child" srcdoc="<script>window.send = function (target, message) { target.postMessage(message, '*'); };</script>"></iframe>
      <div style="height: 5000px"></div>
    </body></html>`;
    const { frame, loaded } = load(page);
    const otherAdmin = load(page, { adminOrigin: 'https://admin.example' });
    const sibling = document.createElement('iframe');
    frames.push(sibling);
    sibling.srcdoc =
      '<script>window.send = function (target, message) { target.postMessage(message, "*"); };</script>';
    const siblingLoaded = new Promise((resolve) => {
      sibling.addEventListener('load', resolve, { once: true });
    });
    document.body.append(sibling);
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    await otherAdmin.frameLoaded;
    await siblingLoaded;
    const scrollTo = (y: number) => toPreviewCommand({ type: 'scroll-to', y });

    (sibling.contentWindow as Window & { send: (target: Window, message: unknown) => void }).send(
      frame.contentWindow!,
      scrollTo(100),
    );
    otherAdmin.frame.contentWindow!.postMessage(scrollTo(200), '*');
    const child = frame.contentDocument!.getElementById('child') as HTMLIFrameElement;
    (child.contentWindow as Window & { send: (target: Window, message: unknown) => void }).send(
      frame.contentWindow!,
      scrollTo(250),
    );
    await wait(100);
    expect(frame.contentWindow!.scrollY).toBe(0);
    expect(otherAdmin.frame.contentWindow!.scrollY).toBe(0);

    frame.contentWindow!.postMessage(scrollTo(300), '*');
    await expect.poll(() => frame.contentWindow!.scrollY).toBe(300);
  });

  it('takes no commands from a window above its parent', async () => {
    const host = document.createElement('iframe');
    frames.push(host);
    host.srcdoc =
      '<script>window.send = function (target, message) { target.postMessage(message, "*"); };</script>';
    const hostLoaded = new Promise((resolve) => {
      host.addEventListener('load', resolve, { once: true });
    });
    document.body.append(host);
    await hostLoaded;
    const { frame, loaded } = load(
      '<!doctype html><html><body><div style="height: 5000px"></div></body></html>',
      { container: host.contentDocument!.body },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    const scrollTo = (y: number) => toPreviewCommand({ type: 'scroll-to', y });

    frame.contentWindow!.postMessage(scrollTo(100), '*');
    await wait(100);
    expect(frame.contentWindow!.scrollY).toBe(0);

    (host.contentWindow as Window & { send: (target: Window, message: unknown) => void }).send(
      frame.contentWindow!,
      scrollTo(300),
    );
    await expect.poll(() => frame.contentWindow!.scrollY).toBe(300);
  });

  it("runs none of the page's own scripts when asked, and still reports that it loaded and its height", async () => {
    const page = `<!doctype html><html><head>
      <script>window.inline = true;</script>
      <script src="data:text/javascript,window.fromFile%20%3D%20true"></script>
      </head><body style="margin: 0" onload="window.handler = true">
      <div style="height: 700px"></div>
      </body></html>`;
    const ran = (frame: HTMLIFrameElement) => {
      const pageWindow = frame.contentWindow as Window & Record<string, unknown>;
      return [pageWindow.inline, pageWindow.fromFile, pageWindow.handler];
    };
    const withScripts = load(page, { style: 'height: 150px' });
    const without = load(page, {
      withoutScripts: true,
      reportHeight: true,
      style: 'height: 150px',
    });
    await expect.poll(withScripts.loaded, { timeout: 10000 }).toBeTruthy();
    await expect.poll(without.loaded, { timeout: 10000 }).toBeTruthy();

    expect(ran(withScripts.frame)).toEqual([true, true, true]);
    expect(ran(without.frame)).toEqual([undefined, undefined, undefined]);
    await expect.poll(() => heights(without.messages)).toEqual([700]);
    // Only a page asked for its height measures itself
    expect(heights(withScripts.messages)).toEqual([]);
  });

  it('shows no frames in a page that runs none of its own scripts', async () => {
    await fakeFrameOrigin(
      'https://frame.example',
      `<!doctype html><script>for (var t = window.parent; ; t = t.parent) { t.postMessage({framed: location.pathname}, '*'); if (t === t.parent) break; }</script>`,
    );
    const framed: string[] = [];
    window.addEventListener(
      'message',
      (event: MessageEvent<{ framed?: string } | null>) => {
        if (event.data?.framed) {
          framed.push(event.data.framed);
        }
      },
      { signal: listeners.signal },
    );
    // Firefox loads no plugin from a faked address, even in a page that runs its scripts
    const plugin = server.browser !== 'firefox';
    // The page's own styles can't show them again
    const page = (path: string) =>
      `<!doctype html><html><head><style>
        iframe, object { display: block !important; width: 200px; height: 50px; }
      </style></head><body>
        <iframe src="https://frame.example${path}"></iframe>
        ${plugin ? `<object data="https://frame.example${path}/object" type="text/html"></object>` : ''}
        <iframe id="written" srcdoc="<p>Framed</p>"></iframe>
      </body></html>`;
    const writtenFrame = ({ frame }: { frame: HTMLIFrameElement }) =>
      frame.contentDocument!.getElementById('written')!;

    const withScripts = load(page('/with-scripts'));
    const without = load(page('/without-scripts'), { withoutScripts: true });
    await expect.poll(withScripts.loaded, { timeout: 10000 }).toBeTruthy();
    await expect.poll(without.loaded, { timeout: 10000 }).toBeTruthy();
    const shown = plugin ? ['/with-scripts', '/with-scripts/object'] : ['/with-scripts'];
    await expect.poll(() => framed.concat().sort()).toEqual(shown);
    await wait(500);

    expect(framed.concat().sort()).toEqual(shown);
    expect(writtenFrame(withScripts).getClientRects()).toHaveLength(1);
    expect(writtenFrame(without).getClientRects()).toHaveLength(0);
  });

  it('reports the height again as the page grows', async () => {
    const { frame, messages, loaded } = load(
      '<!doctype html><html><body style="margin: 0"><div id="content" style="height: 300px"></div></body></html>',
      { withoutScripts: true, reportHeight: true, style: 'height: 150px' },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    await expect.poll(() => heights(messages)).toEqual([300]);

    frame.contentDocument!.getElementById('content')!.style.height = '900px';

    await expect.poll(() => heights(messages)).toEqual([300, 900]);
  });

  it.each([
    ['that runs its own scripts', {}],
    ['that runs none of its own scripts', { withoutScripts: true }],
  ])(
    'keeps working in a page %s, whatever its elements are named',
    async (_description, options) => {
      const names = [
        'querySelector',
        'querySelectorAll',
        'getElementById',
        'baseURI',
        'documentElement',
        'body',
        'addEventListener',
      ];
      const { frame, messages, loaded } = load(
        `<!doctype html><html><body style="margin: 0">
          <div style="height: 700px"><a id="next" href="/next/">Next</a></div>
          <div hidden>${names.map((name) => `<img name="${name}" alt="">`).join('')}</div>
        </body></html>`,
        {
          ...options,
          interactive: true,
          linksInNewTab: true,
          reportHeight: true,
          style: 'height: 150px',
          before: RECORD_OPENED,
        },
      );
      await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
      await expect.poll(() => heights(messages)).toEqual([700]);

      // The test's own lookups are shadowed too
      frame.contentDocument!.links[0].dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true }),
      );
      expect(opened(frame)).toEqual([`${SITE}/next/`]);
    },
  );

  it('opens every web link in a new tab, and none in the frame, when links open in a new tab', async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><body>
        <a id="site" href="/next/">Site</a>
        <a id="other" href="https://example.com/page/" target="_self">Other</a>
        <a id="blank" href="https://example.com/blank/" target="_blank">Blank</a>
        <a id="portal" href="${SITE}/#/portal/signup">Sign up</a>
      </body></html>`,
      { interactive: true, linksInNewTab: true, withoutScripts: true, before: RECORD_OPENED },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    for (const id of ['site', 'other', 'blank', 'portal']) {
      expect(click(frame, id), id).toBe(false);
    }
    expect(
      frame
        .contentDocument!.getElementById('other')!
        .dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })),
    ).toBe(false);
    await wait(100);

    expect(opened(frame)).toEqual([
      `${SITE}/next/`,
      'https://example.com/page/',
      'https://example.com/blank/',
      `${SITE}/#/portal/signup`,
      'https://example.com/page/',
    ]);
    expect(navigations(messages)).toEqual([]);
    expect(frame.contentWindow!.location.href).toBe('about:srcdoc');
  });

  it('opens a mailto: link in the frame itself, and nothing for other schemes, when links open in a new tab', async () => {
    const logged = await watchConsole();
    const tabs = await tabCount();
    const { frame, messages, loaded } = load(
      `<!doctype html><html><body>
        <a href="mailto:hello@example.com">Mail</a>
        <a href="mailto:hello@example.com?subject=Hi" target="_blank">Mail in a new window</a>
        <a href="tel:+100">Call</a>
        <p>The email</p>
      </body></html>`,
      {
        interactive: true,
        linksInNewTab: true,
        withoutScripts: true,
        sandbox: RENDERER_SANDBOX,
        before: RECORD_OPENED_WITH_TARGET,
      },
    );
    frame.title = 'Email';
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    const email = browserPage.frameLocator(browserPage.getByTitle('Email'));

    await email.getByRole('link', { name: 'Mail', exact: true }).click();
    await email.getByRole('link', { name: 'Mail in a new window' }).click();
    await email.getByRole('link', { name: 'Call' }).click();
    // Dispatched, so the browser has no middle click of its own to act on
    expect(
      frame.contentDocument!.links[0].dispatchEvent(
        new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }),
      ),
    ).toBe(false);
    await wait(100);

    expect((frame.contentWindow as Window & { cancelled?: boolean[] }).cancelled).toEqual([
      true,
      true,
      true,
    ]);
    expect(opened(frame)).toEqual([
      ['mailto:hello@example.com', '_self'],
      ['mailto:hello@example.com?subject=Hi', '_self'],
      ['mailto:hello@example.com', '_self'],
    ]);
    expect(navigations(messages)).toEqual([]);
    expect(frame.contentWindow!.location.href).toBe('about:srcdoc');
    expect(frame.contentDocument!.body.textContent).toContain('The email');
    expect(await tabCount()).toBe(tabs);
    expect((await logged()).filter((message) => /mailto|navigat|protocol/i.test(message))).toEqual(
      [],
    );
  });

  it('scrolls to a place in the page that a link goes to, by id or name, when links open in a new tab', async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><body style="margin: 0">
        <div style="height: 1000px">
          <a id="by-id" href="#later">Later</a>
          <a href="#named ">Named</a>
          <a href="#a%20b">Encoded</a>
          <a href="#">Top</a>
          <a href="#TOP">Top by name</a>
          <a href="#nowhere">Nowhere</a>
        </div>
        <div id="later" style="height: 1000px"></div>
        <a name="named" style="display: block; height: 1000px"></a>
        <div id="a%20b" style="height: 1000px"></div>
        <div id="a b" style="height: 1000px"></div>
      </body></html>`,
      {
        interactive: true,
        linksInNewTab: true,
        withoutScripts: true,
        style: 'height: 200px',
        before: RECORD_OPENED,
      },
    );
    frame.title = 'Email';
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    const email = browserPage.frameLocator(browserPage.getByTitle('Email'));
    const win = frame.contentWindow!;
    await email.getByRole('link', { name: 'Later' }).click();
    await expect.poll(() => Math.round(win.scrollY)).toBe(1000);
    await email.getByRole('link', { name: 'Named' }).click();
    await expect.poll(() => Math.round(win.scrollY)).toBe(2000);
    // The fragment as written comes before the one decoded
    await email.getByRole('link', { name: 'Encoded' }).click();
    await expect.poll(() => Math.round(win.scrollY)).toBe(3000);
    await email.getByRole('link', { name: 'Top', exact: true }).click();
    await expect.poll(() => Math.round(win.scrollY)).toBe(0);
    await email.getByRole('link', { name: 'Later' }).click();
    await expect.poll(() => Math.round(win.scrollY)).toBe(1000);
    await email.getByRole('link', { name: 'Top by name' }).click();
    await expect.poll(() => Math.round(win.scrollY)).toBe(0);
    await email.getByRole('link', { name: 'Nowhere' }).click();
    expect(
      frame
        .contentDocument!.getElementById('by-id')!
        .dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })),
    ).toBe(false);
    await wait(300);

    expect(win.scrollY).toBe(0);
    expect(opened(frame)).toEqual([]);
    expect(navigations(messages)).toEqual([]);
  });
});
