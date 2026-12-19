import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { z } from 'zod';

import {
  fakeAdminEndpoint,
  fakeAdminStats,
  fakeAutomations,
  fakeMembers,
  fakeSegmentWrites,
  holdSegmentsList,
  replaceSavedViewsElsewhere,
  settleAnimations,
  settleTransitions,
} from '@test-utils/acceptance';
import { sidebarScreen } from './sidebar.screen';
import {
  beforeDrawn,
  DESIGNS,
  dragView,
  fakePreferencesApi,
  listedViews,
  memberViews,
  postViews,
  renderWithViews,
  sidebarAtRest,
} from './sidebar-saved-views.test-utils';

const showButton = sidebarScreen.showViewsButton;

function memberViewRoute(n: number) {
  return `/members/segments/group-${n}`;
}

async function expectMemberViews(shown: number[], hidden: number[]) {
  for (const n of shown) {
    await expect.element(sidebarScreen.navLink(`Group ${n}`)).toBeVisible();
  }
  for (const n of hidden) {
    await expect.element(sidebarScreen.navLink(`Group ${n}`)).not.toBeInTheDocument();
  }
}

const SegmentOrder = z.object({ segments: z.array(z.object({ id: z.string() })) });

function fakeSegmentsApi(options?: Parameters<typeof fakeSegmentWrites>[0]) {
  const api = fakeSegmentWrites(options);
  return {
    savedOrders: () =>
      api.requests
        .filter(({ method, path }) => method === 'PUT' && path === '/segments/')
        .map(({ body }) => SegmentOrder.parse(body).segments.map(({ id }) => parseInt(id, 16))),
  };
}

interface Point {
  x: number;
  y: number;
}

function centreOf(name: string): Point {
  const { left, top, width, height } = sidebarScreen
    .navLink(name)
    .element()
    .getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
}

/** Whether the row is what's drawn at its own place, and not cut off or covered there. */
function isInSight(name: string) {
  const { x, y } = centreOf(name);
  return sidebarScreen.navLink(name).element().contains(document.elementFromPoint(x, y));
}

/** Drags a view to a place and holds it there, until the function it returns drops it. */
function holdView(name: string, to: Point) {
  const from = centreOf(name);
  const fire = (target: EventTarget, type: string, { x, y }: Point) =>
    target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }),
    );

  fire(sidebarScreen.navLink(name).element(), 'mousedown', from);
  fire(document, 'mousemove', { x: from.x, y: from.y + 5 });
  fire(document, 'mousemove', to);
  return () => fire(document, 'mouseup', to);
}

describe('Sidebar member views', () => {
  beforeEach(() => {
    fakeMembers([]);
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
  });

  it('keeps the Admin 7 frame and sidebar live when Back returns to Members', async () => {
    // A previous trip from Members to Settings on mobile makes React Router
    // replay a view transition on any Back to Members in the same tab.
    sessionStorage.setItem(
      'remix-router-transitions',
      JSON.stringify({ '/members': ['/settings'] }),
    );
    fakeAutomations([]);
    await renderWithViews('/members', memberViews(2), {
      labs: { admin7Design: true, automations: true },
    });
    await expectMemberViews([1, 2], []);
    await sidebarScreen.navLink('Automations').click();
    await expectMemberViews([], [1, 2]);

    // The harness runs the DOM update without taking snapshots. Check what
    // Chromium would capture on both sides of the replayed transition.
    function snapshotNames() {
      const capsule = sidebarScreen
        .shellNav()
        .element()
        .querySelector('[data-slot=floating-sidebar]')!;
      return [document.documentElement, capsule].map(
        (element) => getComputedStyle(element).viewTransitionName,
      );
    }

    const transition = vi.spyOn(document, 'startViewTransition');
    onTestFinished(() => transition.mockRestore());
    const before = snapshotNames();

    window.history.back();
    await expectMemberViews([1, 2], []);
    expect(transition).toHaveBeenCalledOnce();
    expect(before).toEqual(['none', 'none']);
    expect(snapshotNames()).toEqual(['none', 'none']);
  });

  it.each(DESIGNS)(
    'folds a long list to five, opens it in place and remembers the choice ($design design)',
    async ({ labs }) => {
      const preferences = fakePreferencesApi();
      await renderWithViews('/members', memberViews(7), { labs });

      await expectMemberViews([1, 2, 3, 4, 5], [6, 7]);
      await expect.element(showButton()).toMatchTextContent('Show 2 more');
      await expect.element(showButton()).toHaveAttribute('aria-expanded', 'false');

      await showButton().click();

      await expectMemberViews([1, 2, 3, 4, 5, 6, 7], []);
      await expect.element(showButton()).toMatchTextContent('Show less');
      await expect.element(showButton()).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(preferences.savedShowAll).toMatchObject({ showAllMemberViews: true });

      await showButton().click();

      await expectMemberViews([1, 2, 3, 4, 5], [6, 7]);
      await expect.element(showButton()).toMatchTextContent('Show 2 more');
      await expect.poll(preferences.savedShowAll).toMatchObject({ showAllMemberViews: false });
    },
  );

  it('opens the list and says so when the choice cannot be saved', async () => {
    fakeAdminEndpoint(
      'PUT',
      /^\/users\/\w+\//,
      { errors: [{ type: 'InternalServerError', message: 'Something went wrong' }] },
      { status: 500 },
    );
    await renderWithViews('/members', memberViews(7));

    await showButton().click();

    await expectMemberViews([1, 2, 3, 4, 5, 6, 7], []);
    await expect.element(showButton()).toMatchTextContent('Show less');
    await expect
      .element(sidebarScreen.errorToast())
      .toMatchTextContent("Couldn't save your sidebar");
  });

  it('shows the whole list to a staff user who opened it before', async () => {
    await renderWithViews('/members', memberViews(7), { showAllMemberViews: true });

    await expectMemberViews([1, 2, 3, 4, 5, 6, 7], []);
    await expect.element(showButton()).toMatchTextContent('Show less');
  });

  it('does not fold a list when that would hide a single view', async () => {
    await renderWithViews('/members', memberViews(6));

    await expectMemberViews([1, 2, 3, 4, 5, 6], []);
    await expect(showButton()).toHaveCount(0);
  });

  it('keeps the open view in a folded list', async () => {
    await renderWithViews(memberViewRoute(7), memberViews(8));

    await expectMemberViews([1, 2, 3, 4, 5, 7], [6, 8]);
    await expect.element(sidebarScreen.navLink('Group 7')).toHaveAttribute('aria-current', 'page');
    await expect.element(showButton()).toMatchTextContent('Show 2 more');
  });

  it('keeps the row when the open view leaves a single view to hide', async () => {
    fakePreferencesApi();
    await renderWithViews(memberViewRoute(7), memberViews(7));

    await expectMemberViews([1, 2, 3, 4, 5, 7], [6]);
    await expect.element(showButton()).toMatchTextContent('Show 1 more');

    await showButton().click();

    await expectMemberViews([1, 2, 3, 4, 5, 6, 7], []);
    await expect.element(showButton()).toMatchTextContent('Show less');
  });

  it.each(
    DESIGNS.flatMap(({ design, labs }) => [
      { sidebar: `${design} design`, labs },
      {
        sidebar: `${design} design, with more in it`,
        labs: { ...labs, apps: true, automations: true },
      },
    ]),
  )(
    'moves only what is below down, gradually, when the views load late ($sidebar)',
    async ({ labs }) => {
      fakeAdminEndpoint('GET', '/apps/installations/', { app_installations: [] });
      const releaseSegments = holdSegmentsList();
      await renderWithViews('/members', memberViews(7), { labs });
      await expect.element(sidebarScreen.navLink('Members')).toBeVisible();
      await settleTransitions();
      await sidebarAtRest();

      // Whatever the sidebar holds, by where it is. Members itself is drawn again with its views.
      const sidebar = sidebarScreen.shellNav().element();
      const top = (element: Element) => Math.round(element.getBoundingClientRect().top);
      const membersTop = top(sidebarScreen.navLink('Members').element());
      const items = [...sidebar.querySelectorAll('a')]
        .filter((link) => top(link) !== membersTop)
        .map((link) => ({ link, before: top(link) }));

      const below = items.filter(({ before }) => before > membersTop);
      const above = items.filter(({ before }) => before < membersTop);
      expect(above.length).toBeGreaterThan(0);
      expect(below.length).toBeGreaterThan(0);

      const arrived = beforeDrawn(() => document.querySelector('#members-submenu a') !== null);
      releaseSegments();
      await arrived;
      const motion = sidebar.getAnimations({ subtree: true });
      const seek = (time: number) =>
        motion.forEach((animation) => {
          animation.pause();
          animation.currentTime = time;
        });
      const opacity = () =>
        Number(getComputedStyle(document.getElementById('members-submenu')!).opacity);

      seek(0);
      expect(items.map(({ link }) => top(link))).toEqual(items.map(({ before }) => before));
      expect(opacity()).toBe(0);

      seek(250);
      const halfway = below.map(({ link }) => top(link));
      expect(opacity()).toBeGreaterThan(0);
      expect(opacity()).toBeLessThan(1);

      motion.forEach((animation) => animation.finish());
      expect(above.map(({ link }) => top(link))).toEqual(above.map(({ before }) => before));
      expect(opacity()).toBe(1);
      below.forEach(({ link, before }, index) => {
        expect(halfway[index]).toBeGreaterThan(before);
        expect(halfway[index]).toBeLessThan(top(link));
      });
      await expectMemberViews([1, 2, 3, 4, 5], [6, 7]);
    },
  );

  it('leaves a sidebar scrolled past Members where it is when the views load late', async () => {
    const { innerWidth, innerHeight } = window;
    await page.viewport(1280, 300);
    onTestFinished(() => page.viewport(innerWidth, innerHeight));
    fakeAdminEndpoint('GET', '/apps/installations/', { app_installations: [] });
    const releaseSegments = holdSegmentsList();
    await renderWithViews('/members', [...postViews(3), ...memberViews(7)], {
      labs: { apps: true, automations: true },
    });
    await expect.element(sidebarScreen.navLink('Members')).toBeVisible();
    await settleTransitions();
    await sidebarAtRest();
    const settings = sidebarScreen.navLink('Settings').element();
    const scroller = settings.closest('[data-sidebar=content]');
    scroller?.scrollTo(0, scroller.scrollHeight);
    await settleTransitions();
    const top = () => Math.round(settings.getBoundingClientRect().top);
    const before = top();
    expect(sidebarScreen.navLink('Members').element().getBoundingClientRect().bottom).toBeLessThan(
      scroller?.getBoundingClientRect().top ?? 0,
    );

    releaseSegments();
    await expect.poll(() => document.querySelector('#members-submenu a')).not.toBeNull();
    await settleTransitions();

    expect(top()).toBe(before);
  });

  describe('order', () => {
    it.each(DESIGNS)(
      'saves the order after a view is dragged to a new place, without opening it ($design design)',
      async ({ labs }) => {
        const segments = fakeSegmentsApi();
        await renderWithViews('/members', memberViews(4), { labs });
        await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3, 4]);

        await dragView('Group 3', 'Group 1');

        await expect.poll(() => segments.savedOrders()).toEqual([[3, 1, 2, 4]]);
        await expect.poll(() => listedViews('Group')).toEqual([3, 1, 2, 4]);
        await expect
          .element(sidebarScreen.navLink('Group 3'))
          .not.toHaveAttribute('aria-current', 'page');
      },
    );

    it('opens a view from the keyboard without moving it', async () => {
      const segments = fakeSegmentsApi();
      await renderWithViews('/members', memberViews(4));
      await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3, 4]);

      sidebarScreen.navLink('Group 2').element().focus();
      await userEvent.keyboard('{Enter}');

      await expect
        .element(sidebarScreen.navLink('Group 2'))
        .toHaveAttribute('aria-current', 'page');
      expect(segments.savedOrders()).toEqual([]);
    });

    it('shows the last of two quick moves while both are being saved', async () => {
      let answerSaves = () => {};
      const segments = fakeSegmentsApi({
        respondAfter: new Promise<void>((resolve) => {
          answerSaves = resolve;
        }),
      });
      await renderWithViews('/members', memberViews(3));
      await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3]);

      await dragView('Group 3', 'Group 1');
      await expect.poll(() => listedViews('Group')).toEqual([3, 1, 2]);
      await dragView('Group 2', 'Group 3');
      await expect.poll(() => listedViews('Group')).toEqual([2, 3, 1]);

      answerSaves();

      await expect
        .poll(() => segments.savedOrders())
        .toEqual([
          [3, 1, 2],
          [2, 3, 1],
        ]);
      await expect.poll(() => listedViews('Group')).toEqual([2, 3, 1]);
    });

    it('fetches the list again when the order was refused because the list had changed', async () => {
      const segments = fakeSegmentsApi();
      await renderWithViews('/members', memberViews(3));
      await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3]);
      replaceSavedViewsElsewhere(...memberViews(4));

      await dragView('Group 3', 'Group 1');

      await expect.poll(() => segments.savedOrders()).toEqual([[3, 1, 2]]);
      await expect
        .element(sidebarScreen.errorToast())
        .toMatchTextContent("Couldn't save the new order");
      await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3, 4]);
    });

    it('puts the list back and says so when the order cannot be saved', async () => {
      const reorderApi = fakeAdminEndpoint(
        'PUT',
        '/segments/',
        { errors: [{ type: 'InternalServerError', message: 'ER_LOCK_DEADLOCK' }] },
        { status: 500 },
      );
      await renderWithViews('/members', memberViews(3));
      await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3]);

      await dragView('Group 3', 'Group 1');

      await expect.poll(() => reorderApi.requests).toHaveLength(1);
      await expect
        .element(sidebarScreen.errorToast())
        .toMatchTextContent("Couldn't save the new order");
      await expect.element(sidebarScreen.errorToast()).not.toMatchTextContent('ER_LOCK_DEADLOCK');
      await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3]);
    });

    it('moves a view among the rows a folded list shows, leaving the hidden ones in order', async () => {
      const segments = fakeSegmentsApi();
      await renderWithViews(memberViewRoute(7), memberViews(8));
      await expectMemberViews([1, 2, 3, 4, 5, 7], [6, 8]);

      await dragView('Group 7', 'Group 2');

      await expect.poll(() => segments.savedOrders()).toEqual([[1, 7, 2, 3, 4, 5, 6, 8]]);
      await expect.poll(() => listedViews('Group')).toEqual([1, 7, 2, 3, 4]);
      await expect.element(showButton()).toMatchTextContent('Show 3 more');
    });

    it('keeps a view in sight that is dropped on the open view a folded list shows', async () => {
      const segments = fakeSegmentsApi();
      await renderWithViews(memberViewRoute(7), memberViews(8));
      await expectMemberViews([1, 2, 3, 4, 5, 7], [6, 8]);

      await dragView('Group 2', 'Group 7');

      await expect.poll(() => segments.savedOrders()).toEqual([[1, 3, 4, 5, 2, 6, 7, 8]]);
      await expectMemberViews([1, 3, 4, 5, 2, 7], [6, 8]);
    });

    it('leaves the open view of a folded list in its place when it is put back down', async () => {
      const segments = fakeSegmentsApi();
      await renderWithViews(memberViewRoute(7), memberViews(8));
      await expectMemberViews([1, 2, 3, 4, 5, 7], [6, 8]);
      await settleAnimations(sidebarScreen.shellNav().element());

      const drop = holdView('Group 7', centreOf('Group 7'));
      await expect.poll(() => document.querySelector('[data-dragging]')).not.toBeNull();
      drop();
      await expect.poll(() => document.querySelector('[data-dragging]')).toBeNull();
      await dragView('Group 2', 'Group 1');

      await expect.poll(() => segments.savedOrders()).toEqual([[2, 1, 3, 4, 5, 6, 7, 8]]);
    });

    it('drops a view on the last row on show, not on one the fold hides (Admin 7 design)', async () => {
      const segments = fakeSegmentsApi();
      await renderWithViews('/members', memberViews(8), { labs: { admin7Design: true } });
      await expectMemberViews([1, 2, 3, 4, 5], [6, 7, 8]);

      await dragView('Group 2', showButton());

      await expect.poll(() => segments.savedOrders()).toEqual([[1, 3, 4, 5, 2, 6, 7, 8]]);
      await expect.poll(() => listedViews('Group')).toEqual([1, 3, 4, 5, 2]);
      await expect.element(showButton()).toMatchTextContent('Show 3 more');
    });

    it('moves a view across the fold once the whole list shows', async () => {
      const segments = fakeSegmentsApi();
      await renderWithViews('/members', memberViews(7), { showAllMemberViews: true });
      await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3, 4, 5, 6, 7]);

      await dragView('Group 7', 'Group 4');

      await expect.poll(() => segments.savedOrders()).toEqual([[1, 2, 3, 7, 4, 5, 6]]);
      await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3, 7, 4, 5, 6]);
    });

    it.each(DESIGNS)(
      'keeps every row in sight while a view is dragged down past the fold ($design design)',
      async ({ labs }) => {
        const segments = fakeSegmentsApi();
        await renderWithViews('/members', memberViews(7), { labs, showAllMemberViews: true });
        await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3, 4, 5, 6, 7]);
        await settleAnimations(sidebarScreen.shellNav().element());
        const fifth = centreOf('Group 5');
        const seventh = centreOf('Group 7');

        const drop = holdView('Group 5', seventh);

        // Group 6 moves up into the place Group 5 left, above the fold.
        await expect.poll(() => Math.round(centreOf('Group 6').y)).toBe(Math.round(fifth.y));
        expect(isInSight('Group 6')).toBe(true);
        expect(isInSight('Group 7')).toBe(true);

        drop();

        await expect.poll(() => segments.savedOrders()).toEqual([[1, 2, 3, 4, 6, 7, 5]]);
        await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3, 4, 6, 7, 5]);
      },
    );

    it('gives a Super Editor a list that cannot be dragged', async () => {
      const segments = fakeSegmentsApi();
      await renderWithViews('/members', memberViews(3), { role: 'Super Editor' });
      await expect.poll(() => listedViews('Group')).toEqual([1, 2, 3]);

      await dragView('Group 3', 'Group 1');

      expect(listedViews('Group')).toEqual([1, 2, 3]);
      expect(segments.savedOrders()).toEqual([]);
    });
  });
});
