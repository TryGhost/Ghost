import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import {
  allowUnhandledRequests,
  currentUserResponse,
  fakePosts,
  fakePostsListScreen,
  post,
  renderAdminApp,
  settleTransitions,
} from '@test-utils/acceptance';
import { sidebarScreen } from '@/layout/sidebar.screen';
import { holdSlides } from './app-page-frame.held-slides';
import type { TestAppHooks, TestAppSlidePoint } from './app-page-frame.test-app';
import appStylesheet from './app-page-frame.test-app.css?inline';
import { appsScreen } from './apps.screen';
import { APP_ORIGIN, fakeAppPage, fakeInstallations, installation, labs } from './apps.test-utils';

// An app's page on its own origin, which Chromium runs out of process, under real input.

const APP_ROUTE = '/apps/installation-1';

interface Point {
  x: number;
  y: number;
}

function withNavigation(mode: 'full' | 'compact') {
  const me = currentUserResponse();
  me.users[0].accessibility = JSON.stringify({
    navigation: { expanded: { posts: true, members: true }, menu: { visible: true, mode } },
  });
  return me;
}

/** Scrollbars that take room from the page, as on Windows and Linux. */
const CLASSIC_SCROLLBARS =
  '::-webkit-scrollbar { width: 15px; height: 15px; } ::-webkit-scrollbar-thumb { background: #999; }';

async function shadeAppPage({
  tall = false,
  listPage = false,
  inactiveList = false,
  noTitle = false,
  episodeTitle = '',
  episodeDescription = '',
} = {}) {
  const rootScroll = listPage && tall ? 'html { overflow-y: scroll; }' : '';
  const script = await commands.bundleFrameScript('src/apps/app-page-frame.test-app.tsx');
  // A closing tag inside the script or the stylesheet would end it early.
  const literal = (value: unknown) => JSON.stringify(value).replaceAll('</', '<\\/');
  return [
    '<!doctype html><html><head><title>Podcast app</title>',
    `<script>window.process = { env: { NODE_ENV: 'development' } }; window.__SDK_VERSION__ = '0.0.0'; window.__frameFlags = ${literal({ tall, listPage, inactiveList, noTitle, episodeTitle, episodeDescription })};</script>`,
    `<style>${appStylesheet.replaceAll('</style', '<\\/style')}${CLASSIC_SCROLLBARS}${rootScroll}</style>`,
    '</head><body>',
    `<script type="module">${script.replaceAll('</script', '<\\/script')}</script>`,
    '</body></html>',
  ].join('');
}

const inApp = <Hook extends keyof TestAppHooks>(
  hook: Hook,
  ...args: Parameters<TestAppHooks[Hook]>
) => commands.callInFrame(APP_ORIGIN, hook, args) as Promise<ReturnType<TestAppHooks[Hook]>>;

async function openApp(mode: 'full' | 'compact', html?: string) {
  allowUnhandledRequests();
  await fakeAppPage(installation(), { html });
  await renderAdminApp(APP_ROUTE, {
    labs: { ...labs, admin7Design: true },
    boot: { browseMe: { response: withNavigation(mode) } },
  });
  await expect.element(appsScreen.frame()).toBeVisible();
  await expect.poll(sidebarScreen.floatingState).toBe(mode === 'full' ? 'pinned' : 'closed');
}

async function openShadeApp(options: { tall?: boolean } = {}) {
  await openApp('full', await shadeAppPage(options));
  await expect.poll(() => inApp('rect', '#title')).not.toBeNull();
}

let pointer: Point = { x: 0, y: 0 };

async function moveTo(to: Point, steps = 1) {
  const from = pointer;
  for (let step = 1; step <= steps; step += 1) {
    const point = {
      x: from.x + ((to.x - from.x) * step) / steps,
      y: from.y + ((to.y - from.y) * step) / steps,
    };
    await userEvent.hover(page.elementLocator(document.documentElement), {
      position: point,
      force: true,
    });
  }
  pointer = to;
}

async function clickInApp(selector: string) {
  const box = await inApp('rect', selector);
  if (!box) {
    throw new Error(`Nothing in the app matches ${selector}`);
  }
  await userEvent.click(appsScreen.frame(), {
    position: { x: box.left + box.width / 2, y: box.top + box.height / 2 },
  });
}

const navBox = () =>
  document.querySelector('[data-slot=floating-sidebar]')!.getBoundingClientRect();
const controlsVisible = () =>
  document.querySelector('[data-slot=floating-sidebar]')?.getAttribute('data-controls-visible');

interface SlidePoint extends TestAppSlidePoint {
  /** Admin's page's `translateX`: the slide's offset at the start, 0 at the end. */
  page: number;
  footer: number;
}

/**
 * Toggles Admin 7's navigation with its shortcut, holding Admin's and the app's slides paused, and
 * seeks both to each of `points` together.
 */
async function stepThroughSlide(points: number[]) {
  const footer = appsScreen.footer().element();
  const main = footer.closest('main')!;
  const before = {
    footer: footer.getBoundingClientRect().left,
    column: (await inApp('rect', '#column'))!.left,
  };
  const admin: Animation[] = [];
  const release = holdSlides(window, admin);
  onTestFinished(release);
  await inApp('holdSlides');

  await userEvent.keyboard('{Control>}b{/Control}');
  await expect.poll(() => admin.length).toBeGreaterThan(0);
  await expect.poll(async () => (await inApp('slides')).length).toBeGreaterThan(0);
  release();
  const slide = admin.find((animation) => (animation.effect as KeyframeEffect).target === main)!;
  const slides = { admin: slide.effect!.getTiming(), app: await inApp('slides') };

  const at: SlidePoint[] = [];
  for (const point of points) {
    const time = point * Number(slides.admin.duration);
    for (const animation of admin) {
      animation.currentTime = time;
    }
    const app = await inApp('seek', time);
    at.push({
      page: new DOMMatrixReadOnly(getComputedStyle(main).transform).m41,
      footer: footer.getBoundingClientRect().left,
      ...app,
    });
  }
  return {
    slides,
    before,
    at,
    end: async () => {
      for (const animation of admin) {
        animation.finish();
      }
      await inApp('endSlides');
    },
  };
}

describe('An app’s page beneath Admin’s chrome', () => {
  beforeEach(() => {
    fakeInstallations();
    pointer = { x: 0, y: 0 };
  });

  describe('list page titles', () => {
    beforeEach(() => {
      fakePostsListScreen();
      fakePosts([post({ title: 'Field notes', status: 'published' })]);
    });

    for (const [mode, width, docked] of [
      ['full', 900, false],
      ['full', 1600, true],
      ['compact', 1024, false],
      ['full', 1380, false],
      ['compact', 1600, false],
      ['compact', 1600, true],
    ] as const) {
      it(`aligns with Posts at ${width}px with ${mode} navigation${docked ? ' and a docked panel' : ''}`, async () => {
        await page.viewport(width, 800);
        onTestFinished(() => page.viewport(1280, 720));
        await openApp(mode, await shadeAppPage({ listPage: true, tall: width === 1024 }));
        if (docked) {
          window.ghost!.sidePanel.open(document.createElement('iframe'), { size: 'default' });
          await expect.poll(() => appsScreen.frame().element().clientWidth).toBeLessThan(1300);
        }
        const selector = '[data-large-title]';
        await expect.poll(() => inApp('rect', selector)).not.toBeNull();
        await settleTransitions();
        const title = (await inApp('rect', selector))!;
        await expect.poll(() => inApp('opacity', selector)).toBe(1);
        const frame = appsScreen.frame().element().getBoundingClientRect();
        window.location.hash = '#/posts';
        await expect.poll(() => document.querySelector(selector)).not.toBeNull();
        await expect.element(page.getByText('Field notes').first()).toBeVisible();
        await settleTransitions();
        const native = document.querySelector(selector)!.getBoundingClientRect();
        if (width === 900) {
          // Posts keeps its mobile gutter even though the desktop sidebar is pinned.
          const list = document.querySelector('[data-list-page="list-page"]')!;
          expect(native.left - list.getBoundingClientRect().left).toBe(16);
        }
        expect(frame.left + title.left).toBeCloseTo(native.left, 0);
        expect(frame.top + title.top).toBeCloseTo(native.top, 0);
        expect(title.height).toBeCloseTo(native.height, 0);
      });
    }

    it('uses Admin’s page-area type scale on pin and unpin in the app and Posts', async () => {
      await page.viewport(1280, 720);
      onTestFinished(() => page.viewport(1280, 720));
      await openApp('compact', await shadeAppPage({ listPage: true }));
      const heading = '[data-large-title]';
      for (const surface of ['app', 'Posts']) {
        if (surface === 'Posts') {
          window.location.hash = '#/posts';
        }
        const height = async () =>
          surface === 'app'
            ? (await inApp('rect', heading))?.height
            : document.querySelector(heading)?.getBoundingClientRect().height;
        await expect.poll(height).toBeGreaterThan(0);
        const before = await height();
        await userEvent.keyboard('{Control>}b{/Control}');
        await expect.poll(sidebarScreen.floatingState).toBe('pinned');
        await settleTransitions();
        await expect.poll(height).toBeCloseTo(28 * 1.15, 0);
        expect(before!).toBeGreaterThan(40);
        await userEvent.keyboard('{Control>}b{/Control}');
        await expect.poll(sidebarScreen.floatingState).toBe('closed');
        await expect.poll(height).toBeCloseTo(before!, 0);
      }
    });

    it('applies the new Posts title size at the start of the existing navigation slide', async () => {
      await page.viewport(1280, 720);
      onTestFinished(() => page.viewport(1280, 720));
      allowUnhandledRequests();
      await renderAdminApp('/posts', {
        labs: { ...labs, admin7Design: true },
        boot: { browseMe: { response: withNavigation('compact') } },
      });
      const heading = page.getByRole('heading', { name: 'Posts' });
      await expect.element(heading).toBeVisible();
      await settleTransitions();
      const slides: Animation[] = [];
      onTestFinished(holdSlides(window, slides));
      for (const direction of ['pin', 'unpin']) {
        const before = heading.element().getBoundingClientRect().left;
        await userEvent.keyboard('{Control>}b{/Control}');
        await expect.poll(() => slides.length).toBeGreaterThan(0);
        for (const slide of slides) {
          slide.currentTime = 0;
        }
        expect(heading.element().getBoundingClientRect().left, direction).toBeCloseTo(before, 0);
        const firstFrameHeight = heading.element().getBoundingClientRect().height;
        for (const slide of slides.splice(0)) {
          slide.finish();
        }
        await settleTransitions();
        expect(heading.element().getBoundingClientRect().height).toBeCloseTo(firstFrameHeight, 1);
      }
    });

    it('fits the app title beside its actions at the start of the sidebar slide and restores it on unpin', async () => {
      await page.viewport(1050, 720);
      onTestFinished(() => page.viewport(1280, 720));
      await openApp(
        'compact',
        await shadeAppPage({
          listPage: true,
          episodeTitle: 'Behind the scenes of independent publishing',
        }),
      );
      const title = () => inApp('rect', '[data-large-title]');
      await expect.poll(title).not.toBeNull();
      const before = (await title())!;
      await inApp('holdSlides');
      await userEvent.keyboard('{Control>}b{/Control}');
      await expect.poll(async () => (await inApp('slides')).length).toBeGreaterThan(0);
      await inApp('seek', 0);
      const overlaps = async () => {
        const heading = (await title())!;
        const actions = (await inApp('rect', '[data-page-header="actions"]'))!;
        return heading.left + heading.width > actions.left - 1;
      };
      expect(await overlaps()).toBe(false);
      const pinnedWidth = (await title())!.width;
      expect(pinnedWidth).toBeLessThan(before.width);
      await inApp('endSlides');
      expect((await title())!.width).toBeCloseTo(pinnedWidth, 1);
      await userEvent.keyboard('{Control>}b{/Control}');
      await expect.poll(async () => (await title())!.width).toBeCloseTo(before.width, 0);
    });

    it('keeps the controls beside a title that wraps at its smallest size', async () => {
      await page.viewport(1050, 720);
      onTestFinished(() => page.viewport(1280, 720));
      await openApp(
        'full',
        await shadeAppPage({
          listPage: true,
          episodeTitle:
            'Behind the scenes of independent publishing and the people making their voices heard around the world',
        }),
      );
      await expect.poll(() => inApp('rect', '[data-large-title]')).not.toBeNull();
      const heading = (await inApp('rect', '[data-large-title]'))!;
      const column = (await inApp('rect', '[data-page-header="left"]'))!;
      const actions = (await inApp('rect', '[data-page-header="actions"]'))!;
      expect(heading.left + heading.width).toBeLessThan(actions.left);
      expect(column.top).toBeCloseTo(actions.top, 0);
      expect(heading.height).toBeGreaterThan(actions.height);
      // The title wraps to two lines. Its last line shares the controls’ centre.
      expect(heading.top + (3 * heading.height) / 4).toBeCloseTo(
        actions.top + actions.height / 2,
        0,
      );
    });

    it('keeps the compact title in classic Admin on desktop', async () => {
      allowUnhandledRequests();
      await fakeAppPage(installation(), { html: await shadeAppPage({ listPage: true }) });
      await renderAdminApp(APP_ROUTE, { labs: { ...labs, admin7Design: false } });
      await expect.element(appsScreen.frame()).toBeVisible();
      await expect.poll(() => inApp('opacity', '[data-page-header="title"]')).toBe(1);
      expect(await inApp('rect', '[data-large-title]')).toBeNull();
    });

    it.each([
      { label: 'title', noTitle: false, selector: '[data-large-title]' },
      { label: 'titleless list body', noTitle: true, selector: '[data-list-page="body"]' },
    ])(
      'keeps the visible $label in place at the start of each navigation slide',
      async ({ noTitle, selector }) => {
        await openApp('full', await shadeAppPage({ listPage: true, inactiveList: true, noTitle }));
        const content = () => inApp('rect', `#column [data-large-title-host] ${selector}`);
        await expect.poll(content).not.toBeNull();
        for (const direction of ['unpin', 'pin']) {
          await settleTransitions();
          const before = (await content())!.left;
          await inApp('holdSlides');
          await userEvent.keyboard('{Control>}b{/Control}');
          await expect.poll(async () => (await inApp('slides')).length).toBeGreaterThan(0);
          await inApp('seek', 0);
          expect((await content())!.left, direction).toBeCloseTo(before, 0);
          await inApp('endSlides');
        }
      },
    );

    it.each([
      { width: 1050, titleCopies: 1, episodeDescription: '' },
      { width: 900, titleCopies: 3, episodeDescription: '' },
      {
        width: 1700,
        titleCopies: 1,
        episodeDescription:
          'Notes from this week’s conversations with independent publishers. '.repeat(24),
      },
    ])(
      'keeps a title readable on both sides of the handover at $width px',
      async ({ width, titleCopies, episodeDescription }) => {
        await page.viewport(width, 720);
        onTestFinished(() => page.viewport(1280, 720));
        await openApp(
          'full',
          await shadeAppPage({
            tall: true,
            episodeDescription,
            listPage: true,
            episodeTitle:
              'Behind the scenes of independent publishing and the people making their voices heard around the world. '
                .repeat(titleCopies)
                .trim(),
          }),
        );
        const large = '[data-large-title]';
        const compact = '[data-page-header="title"]';
        await expect.poll(() => inApp('opacity', large)).toBe(1);
        const header = (await inApp('rect', '[data-list-page="header"]'))!;
        const heading = (await inApp('rect', large))!;
        if (titleCopies > 1) {
          expect(header.top - heading.top).toBeGreaterThan(20);
        }
        if (episodeDescription) {
          const description = (await inApp('rect', '[data-page-header="description"]'))!;
          expect(description.top).toBeGreaterThanOrEqual(heading.top + heading.height);
        }
        const beforeHandover = Math.ceil(Math.min(header.top, heading.top)) - 1;
        const frameHeight = appsScreen.frame().element().clientHeight;
        for (const [offset, visible, hidden] of [
          [beforeHandover, large, compact],
          [beforeHandover + 2, compact, large],
          [beforeHandover, large, compact],
        ] as const) {
          await inApp('scrollTo', offset);
          await expect.poll(async () => (await inApp('scroll')).y).toBe(offset);
          await expect.poll(() => inApp('opacity', visible)).toBe(1);
          expect(await inApp('opacity', hidden)).toBe(0);
          const title = (await inApp('rect', visible))!;
          expect(title.top).toBeGreaterThanOrEqual(0);
          expect(title.top + title.height).toBeLessThan(frameHeight);
        }
      },
    );

    it('hands the title to the sticky header on scroll and uses the compact header in mobile Admin', async () => {
      await openApp('full', await shadeAppPage({ listPage: true, tall: true }));
      const heading = '[data-large-title]';
      await expect.poll(() => inApp('rect', heading)).not.toBeNull();
      await userEvent.wheel(appsScreen.frame(), { delta: { y: 450 } });
      await expect
        .poll(async () => (await inApp('rect', '[data-list-page="header"]'))?.top)
        .toBe(0);
      await expect.poll(() => inApp('opacity', heading)).toBe(0);
      await expect.poll(() => inApp('opacity', '[data-page-header="title"]')).toBe(1);
      await userEvent.wheel(appsScreen.frame(), { delta: { y: -450 } });
      await expect.poll(() => inApp('opacity', heading)).toBe(1);
      await page.viewport(800, 720);
      onTestFinished(() => page.viewport(1280, 720));
      await expect.poll(() => inApp('rect', heading)).toBeNull();
      await expect.poll(() => inApp('rect', '[data-page-header="title"]')).not.toBeNull();
    });
  });

  describe('Admin 7’s navigation', () => {
    it('closes the unpinned nav once the pointer moves on into the app’s page, and opens it again beside the circle', async () => {
      await openApp('compact');
      const circle = navBox();
      await moveTo({ x: circle.left + circle.width / 2, y: circle.top + circle.height / 2 }, 4);
      await expect.poll(sidebarScreen.floatingState).toBe('open');
      await settleTransitions();

      const open = navBox();
      const y = open.top + 20;
      await moveTo({ x: open.right - 20, y });
      await moveTo({ x: open.right + 30, y }, 5);
      let left = 0;
      let closed = 0;
      const nav = document.querySelector('[data-slot=floating-sidebar]')!;
      const onMove = (event: PointerEvent) => {
        if (!nav.parentElement!.contains(event.target as Node)) {
          left ||= event.timeStamp;
        }
      };
      document.addEventListener('pointermove', onMove);
      const observer = new MutationObserver(() => {
        if (nav.getAttribute('data-state') === 'closed') {
          closed ||= performance.now();
        }
      });
      observer.observe(nav, { attributeFilter: ['data-state'] });
      onTestFinished(() => {
        document.removeEventListener('pointermove', onMove);
        observer.disconnect();
      });
      await moveTo({ x: open.right + 140, y });
      expect(document.elementFromPoint(pointer.x, pointer.y)).toBe(appsScreen.frame().element());

      await expect.poll(sidebarScreen.floatingState, { timeout: 2000 }).toBe('closed');
      // After the same delay as when leaving it over Admin's own pages.
      expect(left).toBeGreaterThan(0);
      expect(closed - left).toBeGreaterThanOrEqual(399);

      await moveTo({ x: circle.left + circle.width / 2, y: circle.bottom + 160 }, 8);
      await expect.poll(sidebarScreen.floatingState).toBe('open');
      expect(appsScreen.frame().element().getBoundingClientRect().left).toBeLessThan(pointer.x);
    });

    it('shows the pinned nav’s controls when the pointer comes to it from the app’s page, and hides them as it goes back', async () => {
      const inPage = { x: 800, y: 400 };
      // So Admin never sees the pointer before it enters the app's page.
      await moveTo({ x: -10, y: inPage.y });
      await openApp('full');
      await moveTo(inPage);
      const nav = navBox();
      expect(controlsVisible()).toBe('false');

      await moveTo({ x: nav.left + nav.width / 2, y: nav.top + 30 }, 12);
      await expect.poll(controlsVisible).toBe('true');
      await expect.element(sidebarScreen.unpinButton()).toBeVisible();

      await moveTo(inPage, 12);
      await expect.poll(controlsVisible, { timeout: 2000 }).toBe('false');
    });
  });

  describe('as Admin 7’s navigation pins and unpins', () => {
    it('slides the app’s page with Admin’s, from where it showed', async () => {
      await openShadeApp();
      await settleTransitions();
      const points = [0, 0.05, 0.15, 0.3, 0.5, 0.8, 1];

      for (const change of ['unpin', 'pin']) {
        const { slides, before, at, end } = await stepThroughSlide(points);
        const [start, finish] = [at[0], at.at(-1)!];

        for (const slide of slides.app) {
          expect([slide.duration, slide.easing], change).toEqual([
            slides.admin.duration,
            slides.admin.easing,
          ]);
        }
        expect(Math.abs(finish.footer - before.footer), change).toBeGreaterThan(200);
        expect(Math.abs(finish.column.left - before.column), change).toBeGreaterThan(200);
        expect(start.footer, change).toBeCloseTo(before.footer, 0);
        expect(start.column.left, change).toBeCloseTo(before.column, 0);

        for (const [index, point] of at.entries()) {
          const label = `${change} at ${points[index]}`;
          const progress = 1 - point.page / start.page;
          const column = finish.column.left + (before.column - finish.column.left) * (1 - progress);
          expect(Math.abs(point.column.left - column), label).toBeLessThan(1);
          expect(point.column.width, label).toBe(finish.column.width);
          expect(point.backdrop, label).toEqual(finish.backdrop);
          expect(point.backdrop.left, label).toBe(0);
          expect(point.toolbar, label).toEqual(finish.toolbar);
          expect(point.pageToolbar, label).toEqual(finish.pageToolbar);
        }

        for (const point of points) {
          await inApp('seek', point * Number(slides.admin.duration));
          expect(await inApp('scrollsSideways'), `${change} at ${point}`).toBe(false);
        }
        await end();
      }
    });

    it('keeps a menu open in the app beside its trigger as the page slides', async () => {
      await openShadeApp();
      await clickInApp('#open-menu');
      await expect.poll(() => inApp('rect', '[role=menu]')).not.toBeNull();
      const offset = async () => {
        const [menu, trigger] = [
          await inApp('rect', '[role=menu]'),
          await inApp('rect', '#open-menu'),
        ];
        return {
          x: Math.round(menu!.left - trigger!.left),
          y: Math.round(menu!.top - trigger!.top),
        };
      };
      await inApp('settle');
      const before = await offset();
      const moved = (await inApp('rect', '#open-menu'))!.left;

      // Dispatched in Admin, as real keys would go to the app's menu, which has focus.
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }));
      await expect.poll(sidebarScreen.floatingState).not.toBe('pinned');
      await expect
        .poll(async () => (await inApp('rect', '#open-menu'))!.left)
        .toBeLessThan(moved - 50);
      await inApp('settle');

      await expect.poll(offset).toEqual(before);
    });
  });

  describe('opening a menu, a select or a dialog', () => {
    for (const tall of [true, false]) {
      it(`leaves a page that ${tall ? 'scrolls' : 'doesn’t scroll'} where it is, scrollbar and all`, async () => {
        await openShadeApp({ tall });
        expect(await inApp('scrolls')).toBe(tall);
        const layout = async () => ({
          title: await inApp('rect', '#title'),
          toolbar: await inApp('rect', '#toolbar'),
          scrollbar: await inApp('scrollbarWidth'),
        });
        const before = await layout();

        const opens = async (trigger: string) => {
          expect(await inApp('bodyStyle'), trigger).toEqual({
            overflow: 'visible',
            marginRight: '0px',
            paddingRight: '0px',
          });
          expect(await layout(), trigger).toEqual(before);
          if (tall) {
            // A dialog covers the page. Scroll the surface the pointer can
            // actually reach, then verify the underlying page stays locked.
            const surface =
              trigger === '#open-dialog' ? appsScreen.overlayFrame() : appsScreen.frame();
            await userEvent.wheel(surface, { delta: { y: 400 } });
            expect((await inApp('scroll')).y, trigger).toBe(0);
          }
        };

        for (const [trigger, popup] of [
          ['#open-menu', '[role=menu]'],
          ['#open-select', '[role=listbox]'],
        ]) {
          await clickInApp(trigger);
          await expect.poll(() => inApp('rect', popup), { message: trigger }).not.toBeNull();
          await opens(trigger);
          await userEvent.keyboard('{Escape}');
          await expect.poll(() => inApp('rect', popup), { message: trigger }).toBeNull();
        }

        await clickInApp('#open-dialog');
        await expect.element(appsScreen.overlayTint()).toBeVisible();
        await opens('#open-dialog');
      });
    }
  });

  it.each([
    ['left', 'open-top-sheet'],
    ['top', 'open-select'],
  ])('opens no %s sheet, leaving Admin and the page usable', async (side, next) => {
    await openShadeApp();
    const hidden = () => [...document.querySelectorAll('[inert], [aria-hidden=true]')];
    const hiddenBefore = hidden();

    await clickInApp(`#open-${side}-sheet`);

    expect(await inApp('rect', '[role=dialog]')).toBeNull();
    await expect.element(appsScreen.overlayFrame()).not.toBeVisible();
    expect(appsScreen.overlayTint().element().className).toContain('opacity-0');
    expect(hidden()).toEqual(hiddenBefore);
    expect(await inApp('bodyStyle')).toEqual({
      overflow: 'visible',
      marginRight: '0px',
      paddingRight: '0px',
    });
    expect(await inApp('activeId')).toBe(`open-${side}-sheet`);
    await userEvent.keyboard('{Tab}');
    expect(await inApp('activeId')).toBe(next);

    await clickInApp('#open-dialog');
    await expect.element(appsScreen.overlayTint()).toBeVisible();
  });
});
