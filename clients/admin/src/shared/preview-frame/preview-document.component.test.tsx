import { afterEach, describe, expect, it } from 'vitest';
import { PREVIEW_MESSAGE_KEY, preparePreviewDocument, toPreviewCommand } from './preview-document';

// The helper runs in a real browser here, in a frame on the test's own origin, which stands in
// for the renderer: what it reports to its parent is what Admin would hear. The site is at an
// address nothing answers on, as a Ghost on a private network is to the renderer.

const SITE = 'http://127.0.0.1:1';

type Message = Record<string, unknown> & { type: string };

const frames: HTMLIFrameElement[] = [];
afterEach(() => {
  frames.splice(0).forEach((frame) => frame.remove());
});

function load(
  html: string,
  options: {
    interactive?: boolean;
    pagePath?: string;
    adminOrigin?: string;
  } = {},
) {
  const messages: Message[] = [];
  const frame = document.createElement('iframe');
  frames.push(frame);
  window.addEventListener('message', (event) => {
    const data = event.data as Message | null;
    if (event.source === frame.contentWindow && data?.[PREVIEW_MESSAGE_KEY] === 1) {
      messages.push(data);
    }
  });
  frame.srcdoc = preparePreviewDocument(html, {
    pageUrl: `${SITE}${options.pagePath ?? '/about/'}`,
    adminOrigin: options.adminOrigin ?? location.origin,
    interactive: options.interactive,
  });
  const frameLoaded = new Promise((resolve) => {
    frame.addEventListener('load', resolve, { once: true });
  });
  document.body.append(frame);
  const loaded = () => messages.find((message) => message.type === 'loaded');
  return { frame, messages, loaded, frameLoaded };
}

function wait(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function click(frame: HTMLIFrameElement, id: string) {
  frame
    .contentDocument!.getElementById(id)!
    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

describe('the preview helper', () => {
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
        <script>
          window.opened = [];
          window.open = function (url) { window.opened.push(url); return null; };
        </script>
      </body></html>`,
      { interactive: true },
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

    expect((frame.contentWindow as Window & { opened?: string[] }).opened).toEqual([
      `${SITE}/next/`,
    ]);
    expect(messages.some((message) => message.type === 'navigate')).toBe(false);
  });

  it("stops forms before the page's own handlers", async () => {
    const { frame, loaded } = load(
      `<!doctype html><html><body>
        <form id="form" action="/subscribe/"><button>Subscribe</button></form>
        <script>
          document.addEventListener('submit', function () { window.submitted = true; });
        </script>
      </body></html>`,
      { interactive: true },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();
    const pageWindow = frame.contentWindow as Window & { submitted?: boolean };

    (frame.contentDocument!.getElementById('form') as HTMLFormElement).requestSubmit();
    await wait(100);

    expect(pageWindow.submitted).toBeUndefined();
    expect(frame.contentDocument!.getElementById('form')).not.toBeNull();
  });

  it("keeps Portal's triggers inert, before the page's own handlers", async () => {
    const { frame, messages, loaded } = load(
      `<!doctype html><html><body>
        <a id="signup" href="#/portal/signup">Sign up</a>
        <button id="signin" data-portal="signin"><span id="signin-label">Sign in</span></button>
        <script>
          document.addEventListener('click', function () { window.portalClicks = (window.portalClicks || 0) + 1; });
        </script>
      </body></html>`,
      { interactive: true },
    );
    await expect.poll(loaded, { timeout: 10000 }).toBeTruthy();

    click(frame, 'signup');
    click(frame, 'signin-label');
    await wait(100);

    expect(frame.contentWindow!.location.hash).toBe('');
    expect(
      (frame.contentWindow as Window & { portalClicks?: number }).portalClicks,
    ).toBeUndefined();
    expect(messages.some((message) => message.type === 'navigate')).toBe(false);
  });

  it("takes commands only from Admin's window, on Admin's origin", async () => {
    const page = '<!doctype html><html><body><div style="height: 5000px"></div></body></html>';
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
    await wait(100);
    expect(frame.contentWindow!.scrollY).toBe(0);
    expect(otherAdmin.frame.contentWindow!.scrollY).toBe(0);

    frame.contentWindow!.postMessage(scrollTo(300), '*');
    await expect.poll(() => frame.contentWindow!.scrollY).toBe(300);
  });
});
