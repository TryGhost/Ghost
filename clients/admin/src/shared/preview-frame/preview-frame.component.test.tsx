import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page as browserPage } from 'vitest/browser';
import { toast } from 'sonner';
import {
  InAppProviders,
  configResponse,
  failFrameOrigin,
  fakeAdminEndpoint,
  fakeFrameOrigin,
  renderInApp,
  siteResponse,
} from '@test-utils/acceptance';
import IframeBuffering from '@/shared/preview-frame/iframe-buffering';
import hostedRenderer from '../../../../../koenig/koenig-lexical/public/embed-renderer/v2.html?raw';
import PreviewFrame from './preview-frame';

const SITE_URL = String(siteResponse().site.url);
const RENDERER_ORIGIN = 'https://renderer.example';

type Probe = {
  navigated?: boolean;
  popup?: boolean;
  opened?: string[];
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
    // Admin is an ancestor, above the preview's host document; tests run in a frame of their own
    for (var t = window.parent; ; t = t.parent) { t.postMessage(message, '*'); if (t === t.parent) break; }
  }); });
</script>`;

const page = (body = '', extra = '') =>
  `<!doctype html><html><head><title>Post</title></head><body>${body}${probeScript(extra)}</body></html>`;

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

    // The host's policy, which allows the renderer's frame only, isn't the page's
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
    expect(frame().dataset.renderer).toBe(RENDERER_ORIGIN);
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
      .toHaveTextContent(/security\.embedPreviewUrl/);
    expect(browserPage.getByRole('button', { name: 'Try again' }).query()).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it("offers a retry when Admin's config doesn't load", async () => {
    fakeAdminEndpoint(
      'GET',
      /^\/config\/(?:\?.*)?$/,
      { errors: [{ message: 'Down' }] },
      { status: 500 },
    );
    await renderInApp(
      <PreviewFrame document={{ html: page(), pageUrl: SITE_URL }} siteUrl={SITE_URL} />,
    );

    await expect.element(browserPage.getByRole('alert')).toHaveTextContent(/didn't load/);
    // The frame's own error is the only one shown
    expect(toast.getToasts()).toEqual([]);
    configureRenderer(`${RENDERER_ORIGIN}/`);
    await browserPage.getByRole('button', { name: 'Try again' }).click();
    await expect
      .poll(() => document.querySelector('iframe')?.dataset.renderer)
      .toBe(RENDERER_ORIGIN);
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
        .toHaveTextContent(/didn't load/);
      expect(onFail).toHaveBeenCalledTimes(1);
      expect(received).toHaveLength(0);

      // Once the renderer answers, retrying renders the page
      await fakeFrameOrigin(RENDERER_ORIGIN, hostedRenderer);
      await browserPage.getByRole('button', { name: 'Try again' }).click();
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
      .toHaveTextContent(/didn't load/);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onLoad).not.toHaveBeenCalled();
  });

  it("keeps the page's frame on the renderer: it can't navigate itself to another page", async () => {
    const siteOrigin = new URL(SITE_URL).origin;
    // A page at the site's address, which reports if the frame gets there
    await fakeFrameOrigin(siteOrigin, page('', 'probe.navigated = true;'));
    const received = probes();
    await renderInApp(
      <PreviewFrame
        document={{
          html: page(
            '',
            `setTimeout(function () { location.href = ${JSON.stringify(`${SITE_URL}other/`)}; }, 100);`,
          ),
          pageUrl: SITE_URL,
        }}
        siteUrl={SITE_URL}
      />,
    );

    await expect.poll(() => received.length).toBe(1);
    await new Promise((resolve) => {
      setTimeout(resolve, 1000);
    });
    expect(received).toHaveLength(1);
    expect(received[0].origin).toBe(RENDERER_ORIGIN);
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

  it('renders a page at most five times, however often it reloads or asks to be rendered', async () => {
    const renders: number[] = [];
    const listener = (event: MessageEvent<{ render?: number } | null>) => {
      if (typeof event.data?.render === 'number') {
        renders.push(event.data.render);
      }
    };
    window.addEventListener('message', listener);
    onTestFinished(() => window.removeEventListener('message', listener));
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
      />,
    );

    await expect.poll(() => renders.length, { timeout: 8000 }).toBeGreaterThan(0);
    await new Promise((resolve) => {
      setTimeout(resolve, 2000);
    });
    expect(Math.max(...renders)).toBeLessThanOrEqual(5);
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
      <form id="form" action="/subscribe/"><button>Subscribe</button></form>`;
    const actions = `
      var opened = [];
      window.open = function (url) { opened.push(url); return null; };
      document.getElementById('handled').addEventListener('click', function (event) { event.preventDefault(); });
      probe.pageSawSubmit = false;
      document.getElementById('form').addEventListener('submit', function () { probe.pageSawSubmit = true; });
      parent.postMessage({ghostPreview: 1, type: 'navigate', url: ${JSON.stringify(badUrl)}}, '*');
      document.getElementById('portal').click();
      document.getElementById('portal-absolute').click();
      document.getElementById('anchor').click();
      document.getElementById('handled').click();
      document.getElementById('elsewhere').click();
      document.getElementById('modified').dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, metaKey: true}));
      document.getElementById('modified-ctrl').dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, ctrlKey: true}));
      document.getElementById('form').requestSubmit();
      document.getElementById('about').click();
      probe.opened = opened;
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
    // The theme's own handler cancelled its click, after the helper had followed it
    await expect
      .poll(() => onNavigate.mock.calls)
      .toEqual([[`${SITE_URL}handled/`], [`${SITE_URL}about/`]]);
    // Another site's page opens in a tab of its own, without a link back. So does a click with
    // a modifier key, whichever key the platform uses: it never takes the frame to the link.
    expect(received[0].opened).toEqual([
      'https://elsewhere.example/',
      `${SITE_URL}modified/`,
      `${SITE_URL}modified-ctrl/`,
    ]);
    // The page's own submit handlers never saw the form, and it didn't take the frame anywhere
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
            '<a id="about" href="/about/">About</a>',
            // A script's click, or the keyboard's, isn't followed either. A refused popup is null,
            // or in Firefox an error.
            `probe.followed = document.getElementById('about').dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
            try { probe.popup = window.open('about:blank') !== null; } catch (e) { probe.popup = false; }
            parent.postMessage({ghostPreview: 1, type: 'navigate', url: ${JSON.stringify(`${SITE_URL}about/`)}}, '*');`,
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
    await expect.element(error, { timeout: 15_000 }).toHaveTextContent(/didn't load/);
    expect(error.element().getAttribute('data-visible')).toBe('true');
  });

  it('shows the next page once it has loaded, where the last one was scrolled to', async () => {
    const received = probes();
    const tall = '<div style="height: 5000px"></div>';
    const first = { html: page(tall, 'window.scrollTo(0, 400);'), pageUrl: SITE_URL };
    const screen = await renderInApp(<IframeBuffering content={first} siteUrl={SITE_URL} />);

    await expect.poll(() => received.length).toBe(1);
    // The helper reports scrolling a moment after it stops
    await new Promise((resolve) => {
      setTimeout(resolve, 400);
    });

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
    const received = probes();
    const shown: string[] = [];
    const named = (name: string) => ({ html: page(`<p>${name}</p>`), pageUrl: SITE_URL });
    const onShow = (document: { html: string }) => {
      shown.push(/<p>(\w+)<\/p>/.exec(document.html)?.[1] ?? '');
    };
    const buffering = (name: string) => (
      <IframeBuffering addDelay={true} content={named(name)} siteUrl={SITE_URL} onShow={onShow} />
    );
    const screen = await renderInApp(buffering('first'));
    await expect.poll(() => shown, { timeout: 5000 }).toEqual(['first']);

    await screen.rerender(<InAppProviders>{buffering('second')}</InAppProviders>);
    // Loaded, and waiting out the delay before it's shown
    await expect.poll(() => received.length).toBe(2);
    await screen.rerender(<InAppProviders>{buffering('third')}</InAppProviders>);

    await expect.poll(() => shown, { timeout: 5000 }).toEqual(['first', 'second', 'third']);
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

    // b, then new content for b (eg, a settings change), which waits for the first to show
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
          pageUrl: `${SITE_URL}b/`,
        })}
      </InAppProviders>,
    );

    await expect.poll(() => late, { timeout: 10000 }).toHaveLength(1);
    expect(late[0]).toBe(300);
  });

  it("keeps the place on the page it's showing when new content is for the same page", async () => {
    const received = probes();
    const tall = '<div style="height: 5000px"></div>';
    const content = (extra = '') => ({ html: page(tall, extra), pageUrl: `${SITE_URL}a/` });
    const buffering = (document: { html: string; pageUrl: string }) => (
      <IframeBuffering content={document} resetsScrollOnNewPage={true} siteUrl={SITE_URL} />
    );
    const screen = await renderInApp(buffering(content('window.scrollTo(0, 400);')));
    await expect.poll(() => received.length).toBe(1);
    await new Promise((resolve) => {
      setTimeout(resolve, 400);
    });

    await screen.rerender(<InAppProviders>{buffering(content())}</InAppProviders>);

    await expect.poll(() => received.length).toBe(2);
    expect(received[1].scrollY).toBe(400);
  });
});
