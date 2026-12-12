import { createRef, useState } from 'react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page as browserPage, server, userEvent } from 'vitest/browser';
import { toast } from 'sonner';
import {
  InAppProviders,
  configResponse,
  failFrameOrigin,
  fakeAdminEndpoint,
  fakeFrameFile,
  fakeFrameOrigin,
  holdFrameLoads,
  renderInApp,
  siteResponse,
  tabCount,
  watchNewTabs,
} from '@test-utils/acceptance';
import IframeBuffering from '@/shared/preview-frame/iframe-buffering';
import hostedRenderer from '../../../../../koenig/koenig-lexical/public/embed-renderer/v2.html?raw';
import PreviewFrame, { type PreviewFrameHandle } from './preview-frame';

const SITE_URL = String(siteResponse().site.url);
const RENDERER_ORIGIN = 'https://renderer.example';

type Probe = {
  popup?: boolean;
  pageSawSubmit?: boolean;
  followed?: boolean;
  origin: string;
  ancestorTitle: string;
  pointerEvents: string;
  scrollY: number;
  storage: string;
};

// Each page reports where it ran once loaded, after the helper has done its work
// Firefox can fire load before the frame has its size, with no computed style yet, so the page
// reports on the next frame
const probeScript = (extra = '') => `<script>
  addEventListener('load', function () { requestAnimationFrame(function () {
    var probe = {};
    ${extra}
    var ancestorTitle = 'unavailable';
    for (var w = window.parent; ; w = w.parent) { try { ancestorTitle = w.document.title; break; } catch (e) {} if (w === w.parent) break; }
    var message = {probe: Object.assign(probe, {
      origin: self.origin,
      ancestorTitle: ancestorTitle,
      pointerEvents: getComputedStyle(document.documentElement).pointerEvents,
      scrollY: window.scrollY,
      storage: (function () {
        try { localStorage.setItem('k', 'v'); sessionStorage.setItem('k', 'w'); return localStorage.getItem('k') + sessionStorage.getItem('k'); } catch (e) { return 'throws'; }
      })()
    })};
    // Admin is the parent; tests run in a frame of their own
    for (var t = window.parent; ; t = t.parent) { t.postMessage(message, '*'); if (t === t.parent) break; }
  }); });
</script>`;

const page = (body = '', extra = '') =>
  `<!doctype html><html><head><title>Post</title></head><body>${body}${probeScript(extra)}</body></html>`;

// An address in the page, which its script reads with `ADDRESS`
const addressHolder = (url: string) => `<div id="address" data-url="${url}"></div>`;
const ADDRESS = "document.getElementById('address').dataset.url";

function probes(): Probe[] {
  const received: Probe[] = [];
  const listener = (event: MessageEvent<{ probe?: Probe } | null>) => {
    if (event.data?.probe) {
      received.push(event.data.probe);
    }
  };
  window.addEventListener('message', listener);
  onTestFinished(() => window.removeEventListener('message', listener));
  return received;
}

// The places on the page a frame has told Admin it was scrolled to
function scrollReports(): number[] {
  const reported: number[] = [];
  const listener = (event: MessageEvent<{ type?: string; y?: number } | null>) => {
    if (event.data?.type === 'scroll' && typeof event.data.y === 'number') {
      reported.push(event.data.y);
    }
  };
  window.addEventListener('message', listener);
  onTestFinished(() => window.removeEventListener('message', listener));
  return reported;
}

function configureRenderer(embedPreviewUrl: string | undefined) {
  const config = configResponse();
  config.config.security = { embedPreviewUrl };
  fakeAdminEndpoint('GET', /^\/config\/(?:\?.*)?$/, config);
}

const frame = () => document.querySelector('iframe') as HTMLIFrameElement;

beforeEach(async () => {
  configureRenderer(`${RENDERER_ORIGIN}/`);
  await fakeFrameOrigin(RENDERER_ORIGIN, hostedRenderer);
});

describe('PreviewFrame', () => {
  it("lets the page's embeds load, on their own origins", async () => {
    const embedOrigin = 'https://embed.example';
    await fakeFrameOrigin(
      embedOrigin,
      `<!doctype html><script>for (var t = window.parent; ; t = t.parent) { t.postMessage({embed: self.origin}, '*'); if (t === t.parent) break; }</script>`,
    );
    const embeds: string[] = [];
    const listener = (event: MessageEvent<{ embed?: string } | null>) => {
      if (event.data?.embed) {
        embeds.push(event.data.embed);
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));

    await renderInApp(
      <PreviewFrame
        document={{ html: page(`<iframe src="${embedOrigin}/video"></iframe>`), pageUrl: SITE_URL }}
        siteUrl={SITE_URL}
      />,
    );

    await expect.poll(() => embeds).toEqual([embedOrigin]);
  });

  it("renders a page on the renderer's origin, separate from Admin", async () => {
    const received = probes();
    const onLoad = vi.fn();
    await renderInApp(
      <PreviewFrame
        document={{ html: page(), pageUrl: SITE_URL }}
        siteUrl={SITE_URL}
        onLoad={onLoad}
      />,
    );

    await expect.poll(() => received.length).toBe(1);
    expect(received[0].origin).toBe(RENDERER_ORIGIN);
    expect(received[0].ancestorTitle).toBe('unavailable');
    // Its origin holds nothing of Admin's, so the page's storage works, as Portal's needs
    expect(received[0].storage).toBe('vw');
    await expect.poll(() => onLoad.mock.calls.length).toBe(1);
  });

  it.each([
    ['no renderer setting', undefined],
    ["a renderer on Admin's own hostname", `${window.location.origin}/renderer/`],
  ])('says previews need the renderer setting with %s, with no retry', async (_name, url) => {
    configureRenderer(url);
    const onFail = vi.fn();
    await renderInApp(
      <PreviewFrame
        document={{ html: page(), pageUrl: SITE_URL }}
        siteUrl={SITE_URL}
        onFail={onFail}
      />,
    );

    await expect
      .element(browserPage.getByRole('alert'))
      .toMatchTextContent(/security\.embedPreviewUrl/);
    expect(browserPage.getByRole('button', { name: 'Try again' }).query()).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it("offers a retry when Admin's config doesn't load", async () => {
    const received = probes();
    fakeAdminEndpoint(
      'GET',
      /^\/config\/(?:\?.*)?$/,
      { errors: [{ message: 'Down' }] },
      { status: 500 },
    );
    await renderInApp(
      <PreviewFrame document={{ html: page(), pageUrl: SITE_URL }} siteUrl={SITE_URL} />,
    );

    await expect.element(browserPage.getByRole('alert')).toMatchTextContent(/didn't load/);
    // The frame's own error is the only one shown
    expect(toast.getToasts()).toEqual([]);
    configureRenderer(`${RENDERER_ORIGIN}/`);
    await browserPage.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => received.map(({ origin }) => origin)).toEqual([RENDERER_ORIGIN]);
    await expect.poll(() => document.activeElement === frame()).toBe(true);
  });

  it(
    "shows an error with a retry when the renderer doesn't answer",
    { timeout: 30_000 },
    async () => {
      await failFrameOrigin(RENDERER_ORIGIN);
      const received = probes();
      const onFail = vi.fn();
      await renderInApp(
        <PreviewFrame
          document={{ html: page(), pageUrl: SITE_URL }}
          siteUrl={SITE_URL}
          onFail={onFail}
        />,
      );

      await expect
        .element(browserPage.getByRole('alert'), { timeout: 15_000 })
        .toMatchTextContent(/didn't load/);
      expect(onFail).toHaveBeenCalledTimes(1);
      expect(received).toHaveLength(0);

      // Once the renderer answers, retrying renders the page, and the keyboard is on it
      await fakeFrameOrigin(RENDERER_ORIGIN, hostedRenderer);
      await browserPage.getByRole('button', { name: 'Try again' }).click();
      await expect.poll(() => document.activeElement === frame()).toBe(true);
      await expect.poll(() => received.length).toBe(1);
      expect(received[0].origin).toBe(RENDERER_ORIGIN);
      expect(browserPage.getByRole('alert').query()).toBeNull();
    },
  );

  it("shows an error when the renderer can't load the site's stylesheets", async () => {
    // A site the renderer can't connect to, such as a Ghost on a private network. Files from
    // elsewhere, such as the public apps from a CDN, may still load, and don't count.
    await failFrameOrigin(new URL(SITE_URL).origin);
    const elsewhere = `data:text/css,${encodeURIComponent('body{margin:0}')}`;
    const onLoad = vi.fn();
    const onFail = vi.fn();
    await renderInApp(
      <PreviewFrame
        document={{
          html: page().replace(
            '</head>',
            `<link rel="stylesheet" href="/assets/built/screen.css"><link rel="stylesheet" href="${elsewhere}"></head>`,
          ),
          pageUrl: SITE_URL,
        }}
        siteUrl={SITE_URL}
        onFail={onFail}
        onLoad={onLoad}
      />,
    );

    await expect
      .element(browserPage.getByRole('alert'), { timeout: 8000 })
      .toMatchTextContent(/didn't load/);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onLoad).not.toHaveBeenCalled();
  });

  it("loads when some of the site's stylesheets load and others fail", async () => {
    // On https, so the renderer's page can load its files: one answers, and the other doesn't
    const siteUrl = 'https://site.example/';
    await failFrameOrigin(siteUrl);
    await fakeFrameFile(`${siteUrl}assets/built/screen.css`, 'body{margin:0}', 'text/css');
    const onLoad = vi.fn();
    const onFail = vi.fn();
    await renderInApp(
      <PreviewFrame
        document={{
          html: page().replace(
            '</head>',
            '<link rel="stylesheet" href="/assets/built/screen.css"><link rel="stylesheet" href="/assets/built/missing.css"></head>',
          ),
          pageUrl: siteUrl,
        }}
        siteUrl={siteUrl}
        onFail={onFail}
        onLoad={onLoad}
      />,
    );

    await expect.poll(() => onLoad.mock.calls.length).toBe(1);
    expect(onFail).not.toHaveBeenCalled();
    expect(browserPage.getByRole('alert').query()).toBeNull();
  });

  it('starts the page where it was scrolled to, reports its scrolling, and takes commands once loaded', async () => {
    const positions: number[] = [];
    const listener = (event: MessageEvent<{ at?: number } | null>) => {
      if (typeof event.data?.at === 'number') {
        positions.push(event.data.at);
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));
    // Holds up loading the page, so a command can be sent while it's loading
    await fakeFrameOrigin('https://slow.example', '<!doctype html>');
    const releasePage = await holdFrameLoads('https://slow.example');
    const content = `<div style="height: 5000px"></div><iframe src="https://slow.example/"></iframe>
      <script>setInterval(function () {
        for (var t = window.parent; ; t = t.parent) { t.postMessage({at: window.scrollY}, '*'); if (t === t.parent) break; }
      }, 50);</script>`;
    const handle = createRef<PreviewFrameHandle>();
    const onLoad = vi.fn();
    const onScroll = vi.fn();
    await renderInApp(
      <PreviewFrame
        ref={handle}
        document={{ html: page(content), pageUrl: SITE_URL }}
        scrollY={400}
        siteUrl={SITE_URL}
        onLoad={onLoad}
        onScroll={onScroll}
      />,
    );

    await expect.poll(() => positions.length).toBeGreaterThan(0);
    expect(onLoad).not.toHaveBeenCalled();
    handle.current!.send({ type: 'scroll-to', y: 900 });
    await releasePage();
    await expect.poll(() => onLoad.mock.calls.length).toBe(1);
    await expect.poll(() => positions.at(-1)).toBe(400);
    expect(positions).not.toContain(900);

    handle.current!.send({ type: 'scroll-to', y: 1200 });
    await expect.poll(() => positions.at(-1)).toBe(1200);
    await expect.poll(() => onScroll.mock.lastCall).toEqual([1200]);
  });

  it('lets the page take its frame to another origin, and acts on nothing the frame sends from there', async () => {
    const otherOrigin = 'https://other.example';
    // Sends what the helper would, before it reports
    const fromOther = `
      for (var i = 0; i < 10; i++) { parent.postMessage({type: 'kg-embed-ready', version: 2, token: 'x' + i}, '*'); }
      parent.postMessage({ghostPreview: 1, type: 'scroll', y: 100}, '*');
      parent.postMessage({ghostPreview: 1, type: 'navigate', url: ${ADDRESS}}, '*');`;
    await fakeFrameOrigin(otherOrigin, page(addressHolder(`${SITE_URL}about/`), fromOther));
    const received = probes();
    const onLoad = vi.fn();
    const onScroll = vi.fn();
    const onNavigate = vi.fn();
    const onFail = vi.fn();
    const frameWith = (name: string, body = '', extra = '') => (
      <PreviewFrame
        key={name}
        document={{ html: page(`<p>${name}</p>${body}`, extra), pageUrl: SITE_URL }}
        interactive={true}
        siteUrl={SITE_URL}
        onFail={onFail}
        onLoad={onLoad}
        onNavigate={onNavigate}
        onScroll={onScroll}
      />
    );
    // Leaves after the helper has said the page loaded, which it does from a timer set at load
    const screen = await renderInApp(
      frameWith(
        'first',
        addressHolder(`${otherOrigin}/next/`),
        `setTimeout(function () { location.href = ${ADDRESS}; }, 0);`,
      ),
    );

    await expect
      .poll(() => received.map(({ origin }) => origin))
      .toEqual([RENDERER_ORIGIN, otherOrigin]);
    expect(onLoad).toHaveBeenCalledTimes(1);
    expect(onScroll).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onFail).not.toHaveBeenCalled();
    expect(browserPage.getByRole('alert').query()).toBeNull();

    // A new document renders as ever
    await screen.rerender(<InAppProviders>{frameWith('second')}</InAppProviders>);
    await expect.poll(() => received.length).toBe(3);
    expect(received[2].origin).toBe(RENDERER_ORIGIN);
    await expect.poll(() => onLoad.mock.calls.length).toBe(2);
    expect(onFail).not.toHaveBeenCalled();
  });

  it('renders the page again when it reloads itself', async () => {
    const received = probes();
    await renderInApp(
      <PreviewFrame
        document={{
          html: page(
            "<script>if (window.name !== 'reloaded') { window.name = 'reloaded'; location.reload(); }</script>",
            "if (window.name !== 'reloaded') { return; }",
          ),
          pageUrl: SITE_URL,
        }}
        siteUrl={SITE_URL}
      />,
    );

    await expect.poll(() => received.length, { timeout: 8000 }).toBe(1);
    expect(received[0].origin).toBe(RENDERER_ORIGIN);
  });

  it('gives each render of a page that runs none of its own scripts a new nonce', async () => {
    // Reports the nonce of each page it's sent, and asks again once by reloading
    await fakeFrameOrigin(
      RENDERER_ORIGIN,
      `<!doctype html><script>
        addEventListener('message', function (event) {
          if (!event.data || event.data.type !== 'kg-embed-render') { return; }
          var nonce = (/<script nonce="([^"]+)"/.exec(event.data.html) || [])[1];
          for (var t = window.parent; ; t = t.parent) { t.postMessage({nonce: nonce}, '*'); if (t === t.parent) break; }
          if (window.name !== 'reloaded') { window.name = 'reloaded'; location.reload(); }
        });
        parent.postMessage({type: 'kg-embed-ready', version: 2, token: 'token'}, '*');
      </script>`,
    );
    const nonces: string[] = [];
    const listener = (event: MessageEvent<{ nonce?: string } | null>) => {
      if (event.data && 'nonce' in event.data) {
        nonces.push(String(event.data.nonce));
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));
    await renderInApp(
      <PreviewFrame
        document={{ html: page(), pageUrl: SITE_URL }}
        siteUrl={SITE_URL}
        withoutScripts={true}
      />,
    );

    await expect.poll(() => nonces.length, { timeout: 8000 }).toBe(2);
    expect(nonces[0]).toMatch(/^[A-Za-z0-9+/=]{24}$/);
    expect(nonces[1]).toMatch(/^[A-Za-z0-9+/=]{24}$/);
    expect(nonces[0]).not.toBe(nonces[1]);
  });

  it('renders a page at most five times, however often it reloads or asks to be rendered, then shows an error', async () => {
    const renders: number[] = [];
    const listener = (event: MessageEvent<{ render?: number } | null>) => {
      if (typeof event.data?.render === 'number') {
        renders.push(event.data.render);
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));
    const onFail = vi.fn();
    await renderInApp(
      <PreviewFrame
        document={{
          html: page(
            `<script>
              window.name = String(Number(window.name || 0) + 1);
              for (var t = window.parent; ; t = t.parent) { t.postMessage({render: Number(window.name)}, '*'); if (t === t.parent) break; }
              for (var i = 0; i < 10; i++) { parent.postMessage({type: 'kg-embed-ready', version: 2, token: 'x' + i}, '*'); }
              location.reload();
            </script>`,
          ),
          pageUrl: SITE_URL,
        }}
        siteUrl={SITE_URL}
        onFail={onFail}
      />,
    );

    await expect.poll(() => renders.length, { timeout: 8000 }).toBeGreaterThan(0);
    await expect.element(browserPage.getByRole('alert')).toMatchTextContent(/didn't load/);
    await new Promise((resolve) => {
      setTimeout(resolve, 2000);
    });
    expect(Math.max(...renders)).toBeLessThanOrEqual(5);
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it("follows the site's own links, even one the theme cancels, and nothing else, when interactive", async () => {
    const received = probes();
    const late: string[] = [];
    const listener = (event: MessageEvent<{ late?: string } | null>) => {
      if (event.data?.late) {
        late.push(event.data.late);
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));
    const onNavigate = vi.fn();
    // Not a page to preview
    const badUrl = `${SITE_URL}ghost/`;
    const links = `
      <a id="about" href="/about/">About</a>
      <a id="anchor" href="#section">Section</a><div id="section"></div>
      <a id="portal" href="#/portal/signup">Sign up</a>
      <a id="portal-absolute" href="${SITE_URL}#/portal/signin">Sign in</a>
      <a id="handled" href="/handled/">Handled by the theme</a>
      <a id="elsewhere" href="https://elsewhere.example/">Elsewhere</a>
      <a id="modified" href="/modified/">Modified</a>
      <a id="modified-ctrl" href="/modified-ctrl/">Modified with Ctrl</a>
      <form id="form" action="/subscribe/"><button>Subscribe</button></form>
      ${addressHolder(badUrl)}`;
    const actions = `
      document.getElementById('handled').addEventListener('click', function (event) { event.preventDefault(); });
      probe.pageSawSubmit = false;
      document.getElementById('form').addEventListener('submit', function () { probe.pageSawSubmit = true; });
      parent.postMessage({ghostPreview: 1, type: 'navigate', url: ${ADDRESS}}, '*');
      document.getElementById('portal').click();
      document.getElementById('portal-absolute').click();
      document.getElementById('anchor').click();
      document.getElementById('handled').click();
      document.getElementById('elsewhere').click();
      document.getElementById('modified').dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, metaKey: true}));
      document.getElementById('modified-ctrl').dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, ctrlKey: true}));
      document.getElementById('form').requestSubmit();
      document.getElementById('about').click();
      // Reports again later, from this document: a form that navigated the frame would have replaced it
      setTimeout(function () {
        for (var t = window.parent; ; t = t.parent) { t.postMessage({late: location.href}, '*'); if (t === t.parent) break; }
      }, 500);`;
    await renderInApp(
      <PreviewFrame
        document={{ html: page(links, actions), pageUrl: SITE_URL }}
        interactive={true}
        siteUrl={SITE_URL}
        onNavigate={onNavigate}
      />,
    );

    await expect.poll(() => received.length).toBe(1);
    // The theme's own handler cancelled its click, after the helper had followed it. Another
    // site's link, and a click with a modifier key, aren't followed in the frame.
    await expect
      .poll(() => onNavigate.mock.calls)
      .toEqual([[`${SITE_URL}handled/`], [`${SITE_URL}about/`]]);
    // The page's own submit handlers never saw the form, and nothing took the frame anywhere
    expect(received[0].pageSawSubmit).toBe(false);
    await expect.poll(() => late).toHaveLength(1);
    expect(late[0]).toBe(`${RENDERER_ORIGIN}/v2.html`);
    expect(received[0].pointerEvents).not.toBe('none');
  });

  it('ignores the pointer, opens nothing and follows nothing unless interactive', async () => {
    const received = probes();
    const onNavigate = vi.fn();
    await renderInApp(
      <PreviewFrame
        document={{
          html: page(
            `<a id="about" href="/about/">About</a>${addressHolder(`${SITE_URL}about/`)}`,
            // A script's click, or the keyboard's, isn't followed either. A refused popup is null,
            // or in Firefox an error.
            `probe.followed = document.getElementById('about').dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
            try { probe.popup = window.open('about:blank') !== null; } catch (e) { probe.popup = false; }
            parent.postMessage({ghostPreview: 1, type: 'navigate', url: ${ADDRESS}}, '*');`,
          ),
          pageUrl: SITE_URL,
        }}
        siteUrl={SITE_URL}
        onNavigate={onNavigate}
      />,
    );

    await expect.poll(() => received.length).toBe(1);
    expect(received[0].pointerEvents).toBe('none');
    expect(received[0].followed).toBe(false);
    expect(received[0].popup).toBe(false);
    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("runs none of the page's own scripts when asked, and reports its height once loaded", async () => {
    const ran: string[] = [];
    const listener = (event: MessageEvent<{ ran?: string } | null>) => {
      if (event.data?.ran) {
        ran.push(event.data.ran);
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));
    const report = (name: string) =>
      `for (var t = window.parent; ; t = t.parent) { t.postMessage({ran: '${name}'}, '*'); if (t === t.parent) break; }`;
    const html = `<!doctype html><html><head>
      <script>${report('inline')}</script>
      <script src="data:text/javascript,${encodeURIComponent(report('file'))}"></script>
      </head><body style="margin: 0" onload="${report('handler')}">
      <div style="height: 1234px"></div>
      </body></html>`;
    const onLoad = vi.fn();
    const onHeight = vi.fn();
    const withScriptsLoaded = vi.fn();
    await renderInApp(
      <>
        <PreviewFrame
          document={{ html, pageUrl: SITE_URL }}
          siteUrl={SITE_URL}
          onLoad={withScriptsLoaded}
        />
        <PreviewFrame
          document={{ html, pageUrl: SITE_URL }}
          siteUrl={SITE_URL}
          withoutScripts={true}
          onHeight={onHeight}
          onLoad={onLoad}
        />
      </>,
    );

    await expect.poll(() => onHeight.mock.calls).toEqual([[1234]]);
    await expect.poll(() => withScriptsLoaded.mock.calls.length).toBe(1);
    expect(onLoad).toHaveBeenCalledTimes(1);
    // Only from the page that runs its own scripts
    expect([...ran].sort()).toEqual(['file', 'handler', 'inline']);
  });

  it('opens links in a new tab and stays where it is, when links open in a new tab', async () => {
    // A tab that the frame's sandbox still held could submit no form
    const openedTabs = await watchNewTabs(
      'https://elsewhere.example',
      '<!doctype html><form method="post" action="/sent"></form><script>document.forms[0].submit();</script>',
    );
    await watchNewTabs(SITE_URL);
    const onLoad = vi.fn();
    const onNavigate = vi.fn();
    await renderInApp(
      <PreviewFrame
        document={{
          html: `<!doctype html><html><body>
            <a href="https://elsewhere.example/post/">Elsewhere</a>
            <a href="/about/" target="_self">About</a>
          </body></html>`,
          pageUrl: SITE_URL,
        }}
        interactive={true}
        linksInNewTab={true}
        siteUrl={SITE_URL}
        title="Email"
        withoutScripts={true}
        onLoad={onLoad}
        onNavigate={onNavigate}
      />,
    );
    await expect.poll(() => onLoad.mock.calls.length).toBe(1);
    const email = browserPage.frameLocator(browserPage.getByTitle('Email'));

    await email.getByRole('link', { name: 'Elsewhere' }).click();
    await email.getByRole('link', { name: 'About' }).click();

    await expect
      .poll(async () => (await openedTabs()).sort())
      .toEqual([
        `${SITE_URL}about/`,
        'https://elsewhere.example/post/',
        'https://elsewhere.example/sent',
      ]);
    // The frame still shows the page, which loaded once
    await email.getByRole('link', { name: 'Elsewhere' }).click();
    await expect.poll(() => openedTabs().then((tabs) => tabs.length)).toBe(5);
    expect(onLoad).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('scrolls Admin to a place in the email that a link goes to, where the browser lets it, and opens no tab for it', async () => {
    const openedTabs = await watchNewTabs(SITE_URL);
    const tabs = await tabCount();
    function ScrollingEmail() {
      const [height, setHeight] = useState(0);
      return (
        <div data-testid="scroller" style={{ height: 300, overflowY: 'auto' }}>
          <div style={{ height }}>
            <PreviewFrame
              className="block size-full"
              document={{
                html: `<!doctype html><html><body style="margin: 0">
                  <div style="height: 1000px">
                    <a href="#later">Later</a>
                    <a href=" #named">Named</a>
                    <a href="#missing">Missing</a>
                    <a href="${SITE_URL}#/portal/signup">Sign up</a>
                  </div>
                  <div id="later" style="height: 2000px"></div>
                  <a name="named" style="display: block; height: 2000px"></a>
                </body></html>`,
                pageUrl: SITE_URL,
              }}
              interactive={true}
              linksInNewTab={true}
              siteUrl={SITE_URL}
              title="Email"
              withoutScripts={true}
              onHeight={setHeight}
            />
          </div>
        </div>
      );
    }
    await renderInApp(<ScrollingEmail />);
    const scroller = browserPage.getByTestId('scroller').element();
    await expect.poll(() => scroller.scrollHeight).toBe(5000);
    const email = browserPage.frameLocator(browserPage.getByTitle('Email'));

    const settle = () =>
      new Promise((resolve) => {
        setTimeout(resolve, 300);
      });

    // WebKit scrolls no parent of a frame on another origin, so there these links do nothing
    if (server.browser === 'webkit') {
      await email.getByRole('link', { name: 'Later' }).click();
      await settle();
      expect(scroller.scrollTop).toBe(0);
    } else {
      await email.getByRole('link', { name: 'Later' }).click();
      await expect.poll(() => scroller.scrollTop).toBe(1000);
      await email.getByRole('link', { name: 'Named', exact: true }).click();
      await expect.poll(() => scroller.scrollTop).toBe(3000);
    }

    scroller.scrollTop = 0;
    await email.getByRole('link', { name: 'Missing' }).click();
    await settle();
    expect(scroller.scrollTop).toBe(0);
    expect(await openedTabs()).toEqual([]);

    // A link to the site with a hash isn't a place in the email. The tab's request has no hash.
    await email.getByRole('link', { name: 'Sign up' }).click();
    await expect.poll(openedTabs).toEqual([SITE_URL]);
    await expect.poll(tabCount).toBe(tabs);
  });

  it("follows none of the page's navigate messages when links open in a new tab", async () => {
    const received = probes();
    const onNavigate = vi.fn();
    const navigateLater = `setInterval(function () {
      parent.postMessage({ghostPreview: 1, type: 'navigate', url: ${ADDRESS}}, '*');
    }, 100);`;
    await renderInApp(
      <PreviewFrame
        document={{
          html: page(addressHolder(`${SITE_URL}about/`), navigateLater),
          pageUrl: SITE_URL,
        }}
        interactive={true}
        linksInNewTab={true}
        siteUrl={SITE_URL}
        onNavigate={onNavigate}
      />,
    );
    await expect.poll(() => received.length).toBe(1);

    await new Promise((resolve) => {
      setTimeout(resolve, 500);
    });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('stays as interactive as it was made, for its life', async () => {
    const received = probes();
    const onNavigate = vi.fn();
    const navigateLater = `setInterval(function () {
      parent.postMessage({ghostPreview: 1, type: 'navigate', url: ${ADDRESS}}, '*');
    }, 100);`;
    const frameWith = (interactive: boolean) => (
      <PreviewFrame
        document={{
          html: page(addressHolder(`${SITE_URL}about/`), navigateLater),
          pageUrl: SITE_URL,
        }}
        interactive={interactive}
        siteUrl={SITE_URL}
        onNavigate={onNavigate}
      />
    );
    const screen = await renderInApp(frameWith(false));
    await expect.poll(() => received.length).toBe(1);

    await screen.rerender(<InAppProviders>{frameWith(true)}</InAppProviders>);
    await new Promise((resolve) => {
      setTimeout(resolve, 500);
    });
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe('IframeBuffering', () => {
  it("shows a page's error in place of the page on screen", { timeout: 30_000 }, async () => {
    const received = probes();
    const screen = await renderInApp(
      <IframeBuffering content={{ html: page(), pageUrl: SITE_URL }} siteUrl={SITE_URL} />,
    );
    await expect.poll(() => received.length).toBe(1);

    // The renderer stops answering
    await failFrameOrigin(RENDERER_ORIGIN);
    await screen.rerender(
      <InAppProviders>
        <IframeBuffering
          content={{ html: page('<p>next</p>'), pageUrl: SITE_URL }}
          siteUrl={SITE_URL}
        />
      </InAppProviders>,
    );

    const error = browserPage.getByRole('alert');
    await expect.element(error, { timeout: 15_000 }).toMatchTextContent(/didn't load/);
    expect(error.element().getAttribute('data-visible')).toBe('true');
  });

  it("keeps a page off the screen when it loads again, and it can't be focused while out of sight", async () => {
    const shown: string[] = [];
    const onShow = (document: { pageUrl: string }) => {
      shown.push(document.pageUrl);
    };
    const firstUrl = `${SITE_URL}first/`;
    const secondUrl = `${SITE_URL}second/`;
    const slot = (url: string) => document.querySelector<HTMLElement>(`[data-page-url="${url}"]`);
    // The first page can't load the site's stylesheet, so it shows its error, with a retry
    await failFrameOrigin(new URL(SITE_URL).origin);
    const first = {
      html: page().replace(
        '</head>',
        '<link rel="stylesheet" href="/assets/built/screen.css"></head>',
      ),
      pageUrl: firstUrl,
    };
    const buffering = (content: { html: string; pageUrl: string }) => (
      <IframeBuffering content={content} siteUrl={SITE_URL} onShow={onShow} />
    );
    const screen = await renderInApp(buffering(first));
    await expect.poll(() => shown, { timeout: 8000 }).toEqual([firstUrl]);

    // Each later page has a field, and says when the keyboard reaches it
    const focusable = (name: string) =>
      page(
        `<input aria-label="Search"><script>addEventListener('focusin', function () { for (var t = window.parent; ; t = t.parent) { t.postMessage({focused: '${name}'}, '*'); if (t === t.parent) break; } });</script>`,
      );
    const focused: string[] = [];
    const listener = (event: MessageEvent<{ focused?: string } | null>) => {
      if (event.data?.focused) {
        focused.push(event.data.focused);
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));
    await screen.rerender(
      <InAppProviders>
        {buffering({ html: focusable('second'), pageUrl: secondUrl })}
      </InAppProviders>,
    );
    await expect.poll(() => shown).toEqual([firstUrl, secondUrl]);

    await expect.poll(() => slot(firstUrl)!.dataset.visible).toBe('false');
    const retry = slot(firstUrl)!.querySelector('button')!;
    retry.focus();
    expect(document.activeElement).not.toBe(retry);
    await userEvent.tab();
    expect(slot(firstUrl)!.contains(document.activeElement)).toBe(false);

    // Rendering it again, it fails again, out of sight
    retry.click();
    await expect.poll(() => slot(firstUrl)?.tagName).toBe('IFRAME');
    expect(document.activeElement).not.toBe(slot(firstUrl));
    await expect.poll(() => slot(firstUrl)?.tagName, { timeout: 8000 }).toBe('DIV');
    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });
    expect(shown).toEqual([firstUrl, secondUrl]);
    expect(slot(firstUrl)!.dataset.visible).toBe('false');
    expect(slot(secondUrl)!.dataset.visible).toBe('true');

    // A page that has loaded can't be focused while out of sight either
    const thirdUrl = `${SITE_URL}third/`;
    await screen.rerender(
      <InAppProviders>{buffering({ html: focusable('third'), pageUrl: thirdUrl })}</InAppProviders>,
    );
    await expect.poll(() => slot(secondUrl)?.dataset.visible).toBe('false');
    // Focus moves to the page on screen, and can't go back to the one before
    slot(thirdUrl)!.focus();
    slot(secondUrl)!.focus();
    expect(document.activeElement).toBe(slot(thirdUrl));
    // From a control before both frames, the keyboard goes past the page out of sight, the first
    // of them, into the page on screen
    expect(slot(secondUrl)!.compareDocumentPosition(slot(thirdUrl)!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    const before = document.createElement('input');
    document.body.prepend(before);
    onTestFinished(() => before.remove());
    before.focus();
    focused.length = 0;
    await userEvent.tab();
    await expect.poll(() => focused).toEqual(['third']);
  });

  it('shows the next page once it has loaded, where the last one was scrolled to', async () => {
    const received = probes();
    const reported = scrollReports();
    const tall = '<div style="height: 5000px"></div>';
    const first = { html: page(tall, 'window.scrollTo(0, 400);'), pageUrl: SITE_URL };
    const screen = await renderInApp(<IframeBuffering content={first} siteUrl={SITE_URL} />);

    await expect.poll(() => received.length).toBe(1);
    await expect.poll(() => reported).toContain(400);

    const second = { html: page(tall), pageUrl: SITE_URL };
    await screen.rerender(
      <InAppProviders>
        <IframeBuffering content={second} siteUrl={SITE_URL} />
      </InAppProviders>,
    );

    await expect.poll(() => received.length).toBe(2);
    expect(received[1].scrollY).toBe(400);
    const frames = Array.from(document.querySelectorAll('iframe'));
    await expect
      .poll(() => frames.map((iframe) => iframe.dataset.visible))
      .toEqual(['true', 'false']);
  });

  it('lets the page loading out of sight finish through a burst of changes, then shows the newest', async () => {
    const shown: string[] = [];
    const named = (name: string) => ({ html: page(`<p>${name}</p>`), pageUrl: SITE_URL });
    const onShow = (document: { html: string }) => {
      shown.push(/<p>(\w+)<\/p>/.exec(document.html)?.[1] ?? '');
    };
    const screen = await renderInApp(
      <IframeBuffering content={named('first')} siteUrl={SITE_URL} onShow={onShow} />,
    );
    await expect.poll(() => shown).toEqual(['first']);

    const rerender = (name: string) =>
      screen.rerender(
        <InAppProviders>
          <IframeBuffering content={named(name)} siteUrl={SITE_URL} onShow={onShow} />
        </InAppProviders>,
      );
    await rerender('second');
    await rerender('third');

    await expect.poll(() => shown, { timeout: 10000 }).toEqual(['first', 'second', 'third']);
  });

  it('keeps a page that has loaded while it waits to be shown', async () => {
    // Each page says it has loaded after the helper has told Admin
    const loaded: string[] = [];
    const listener = (event: MessageEvent<{ loaded?: string } | null>) => {
      if (event.data?.loaded) {
        loaded.push(event.data.loaded);
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));
    const shown: string[] = [];
    const named = (name: string) => ({
      html: page(
        `<p>${name}</p><script>addEventListener('load', function () { setTimeout(function () { parent.postMessage({loaded: '${name}'}, '*'); }, 0); });</script>`,
      ),
      pageUrl: SITE_URL,
    });
    const onShow = (document: { html: string }) => {
      shown.push(/<p>(\w+)<\/p>/.exec(document.html)?.[1] ?? '');
    };
    const buffering = (name: string) => (
      <IframeBuffering addDelay={true} content={named(name)} siteUrl={SITE_URL} onShow={onShow} />
    );
    const screen = await renderInApp(buffering('first'));
    await expect.poll(() => shown, { timeout: 5000 }).toEqual(['first']);

    // The delay before a loaded page is shown passes only when the test lets it
    const showDelays: Array<() => void> = [];
    const setTimeout = window.setTimeout.bind(window);
    const delays = vi.spyOn(window, 'setTimeout').mockImplementation(((
      handler: TimerHandler,
      timeout?: number,
      ...args: unknown[]
    ) => {
      if (timeout === 500 && typeof handler === 'function') {
        showDelays.push(handler as () => void);
        return 0;
      }
      return setTimeout(handler, timeout, ...args);
    }) as typeof window.setTimeout);
    onTestFinished(() => delays.mockRestore());
    const endDelay = () => {
      expect(showDelays).toHaveLength(1);
      showDelays.splice(0)[0]();
    };

    await screen.rerender(<InAppProviders>{buffering('second')}</InAppProviders>);
    // Loaded, and waiting out the delay before it's shown
    await expect.poll(() => loaded).toContain('second');
    await screen.rerender(<InAppProviders>{buffering('third')}</InAppProviders>);
    endDelay();
    expect(shown).toEqual(['first', 'second']);

    await expect.poll(() => loaded).toContain('third');
    endDelay();
    expect(shown).toEqual(['first', 'second', 'third']);
  });

  it('starts each new page at the top, however quickly they follow each other', async () => {
    const received = probes();
    const late: number[] = [];
    const listener = (event: MessageEvent<{ lateScroll?: number } | null>) => {
      if (typeof event.data?.lateScroll === 'number') {
        late.push(event.data.lateScroll);
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));
    // Holds up loading the page it's in, so that page is still loading when the one before is
    // scrolled
    await fakeFrameOrigin('https://slow.example', '<!doctype html>', 2000);
    const tall = '<div style="height: 5000px"></div>';
    const reportLater = `<script>addEventListener('load', function () { setTimeout(function () {
      for (var t = window.parent; ; t = t.parent) { t.postMessage({lateScroll: window.scrollY}, '*'); if (t === t.parent) break; }
    }, 800); });</script>`;
    const buffering = (document: { html: string; pageUrl: string }) => (
      <IframeBuffering content={document} resetsScrollOnNewPage={true} siteUrl={SITE_URL} />
    );
    const screen = await renderInApp(buffering({ html: page(tall), pageUrl: `${SITE_URL}a/` }));
    await expect.poll(() => received.length).toBe(1);

    // b is scrolled once it's shown, while c, another page, waits for it and then loads
    await screen.rerender(
      <InAppProviders>
        {buffering({
          html: page(tall, 'setTimeout(function () { window.scrollTo(0, 300); }, 600);'),
          pageUrl: `${SITE_URL}b/`,
        })}
      </InAppProviders>,
    );
    await screen.rerender(
      <InAppProviders>
        {buffering({
          html: page(`${tall}<iframe src="https://slow.example/"></iframe>${reportLater}`),
          pageUrl: `${SITE_URL}c/`,
        })}
      </InAppProviders>,
    );

    await expect.poll(() => late, { timeout: 10000 }).toHaveLength(1);
    expect(late[0]).toBe(0);
  });

  it('keeps the place on a page just shown when its next content was waiting for it', async () => {
    const received = probes();
    const reported = scrollReports();
    const positions: number[] = [];
    const listener = (event: MessageEvent<{ at?: number } | null>) => {
      if (typeof event.data?.at === 'number') {
        positions.push(event.data.at);
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));
    // Holds up loading the page it's in, so that page is still loading when the one before is
    // scrolled
    await fakeFrameOrigin('https://slow.example', '<!doctype html>');
    const releaseNext = await holdFrameLoads('https://slow.example');
    const tall = '<div style="height: 5000px"></div>';
    // The reader scrolls the page
    const scrollable = `<script>addEventListener('message', function (event) {
      if (event.data && typeof event.data.scrollPage === 'number') { window.scrollTo(0, event.data.scrollPage); }
    });</script>`;
    const reportPosition = `<script>setInterval(function () {
      for (var t = window.parent; ; t = t.parent) { t.postMessage({at: window.scrollY}, '*'); if (t === t.parent) break; }
    }, 50);</script>`;
    const buffering = (document: { html: string; pageUrl: string }) => (
      <IframeBuffering content={document} resetsScrollOnNewPage={true} siteUrl={SITE_URL} />
    );
    const screen = await renderInApp(buffering({ html: page(tall), pageUrl: `${SITE_URL}a/` }));
    await expect.poll(() => received.length).toBe(1);

    // b, then new content for b (eg, a settings change), which waits for the first to show
    await screen.rerender(
      <InAppProviders>
        {buffering({ html: page(`${tall}${scrollable}`), pageUrl: `${SITE_URL}b/` })}
      </InAppProviders>,
    );
    await screen.rerender(
      <InAppProviders>
        {buffering({
          html: page(`${tall}<iframe src="https://slow.example/"></iframe>${reportPosition}`),
          pageUrl: `${SITE_URL}b/`,
        })}
      </InAppProviders>,
    );
    const shownFrame = () =>
      Array.from(document.querySelectorAll('iframe')).find(
        (iframe) => iframe.dataset.visible === 'true',
      );
    await expect.poll(() => shownFrame()?.dataset.pageUrl).toBe(`${SITE_URL}b/`);
    shownFrame()!.contentWindow!.postMessage({ scrollPage: 300 }, '*');
    await expect.poll(() => reported).toContain(300);
    await releaseNext();

    await expect.poll(() => positions.at(-1)).toBe(300);
  });

  it("keeps the place on the page it's showing when new content is for the same page", async () => {
    const received = probes();
    const reported = scrollReports();
    const tall = '<div style="height: 5000px"></div>';
    const content = (extra = '') => ({ html: page(tall, extra), pageUrl: `${SITE_URL}a/` });
    const buffering = (document: { html: string; pageUrl: string }) => (
      <IframeBuffering content={document} resetsScrollOnNewPage={true} siteUrl={SITE_URL} />
    );
    const screen = await renderInApp(buffering(content('window.scrollTo(0, 400);')));
    await expect.poll(() => received.length).toBe(1);
    await expect.poll(() => reported).toContain(400);

    await screen.rerender(<InAppProviders>{buffering(content())}</InAppProviders>);

    await expect.poll(() => received.length).toBe(2);
    expect(received[1].scrollY).toBe(400);
  });
});
