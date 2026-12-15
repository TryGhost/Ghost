import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  currentRoute,
  fakeAdminEndpoint,
  fakeMembers,
  member,
  fakeAdminStats,
  renderAdminApp,
  tier,
} from '@test-utils/acceptance';
import { sidebarScreen } from '@/layout/sidebar.screen';
import { membersScreen } from './members.screen';
import { rowSurfaceClasses } from '@tryghost/shade/components';

afterEach(async () => {
  await page.viewport(1280, 800);
});

beforeEach(() => {
  fakeAdminStats.memberCount();
  fakeAdminStats.mrr();
});

describe('Members row surfaces', () => {
  it.each([false, true])(
    'positions member padding inside or outside the row with admin7Design %s',
    async (admin7Design) => {
      fakeMembers([member({ name: 'Ada Lovelace' })]);
      await renderAdminApp('/members', { labs: { admin7Design } });
      const row = membersScreen.memberRow('Ada Lovelace');
      await expect.element(row).toBeVisible();
      expect(getComputedStyle(row.getByRole('cell').elements()[0]).paddingLeft).toBe(
        admin7Design ? '16px' : '0px',
      );
      expect(getComputedStyle(membersScreen.horizontalScrollElement()!).paddingLeft).toBe(
        admin7Design ? '0px' : '16px',
      );
    },
  );

  it.each([
    [390, false],
    [768, false],
    [390, true],
    [768, true],
  ] as const)(
    'keeps the last visible cell clickable at %spx with admin7Design %s',
    async (width, admin7Design) => {
      await page.viewport(width, 800);
      const ada = member({ name: 'Ada Lovelace' });
      fakeMembers([ada]);
      fakeAdminEndpoint('GET', new RegExp(`^/members/${ada.id}/`), { members: [ada] });
      fakeAdminEndpoint('GET', /^\/members\/events\//, {
        events: [],
        meta: { pagination: { page: 1, limit: 5, pages: 1, total: 0, next: null, prev: null } },
      });
      await renderAdminApp('/members', { labs: { admin7Design } });

      const row = membersScreen.memberRow('Ada Lovelace');
      await expect.element(row).toBeVisible();
      const cells = row.getByRole('cell').elements();
      expect(cells).toHaveLength(width < 480 ? 1 : 2);
      const end = cells.at(-1)!;
      await row.hover();
      const surface = getComputedStyle(end, '::before');
      expect(surface.right).toBe(admin7Design ? '0px' : '-16px');
      expect(parseFloat(surface.borderTopRightRadius) > 0).toBe(!admin7Design);
      expect(parseFloat(surface.borderBottomRightRadius) > 0).toBe(!admin7Design);
      expect(getComputedStyle(end).paddingRight).toBe(
        admin7Design ? (width < 640 ? '8px' : '16px') : '0px',
      );
      expect(surface.opacity).toBe(width < 640 ? '0' : '1');

      row.element().classList.add(rowSurfaceClasses.inset);
      expect(getComputedStyle(cells[0], '::before').left).toBe('0px');
      expect(getComputedStyle(end, '::before').right).toBe('0px');
      row.element().classList.remove(rowSurfaceClasses.inset);

      await row.click({
        position: {
          x: row.element().getBoundingClientRect().width + (admin7Design ? -8 : 8),
          y: 12,
        },
      });
      await expect.poll(currentRoute).toBe(`/members/${ada.id}?back=%2Fmembers`);
    },
  );

  it.each([false, true])(
    'keeps member identity, tiers and dates readable with admin7Design %s',
    async (admin7Design) => {
      await page.viewport(1600, 900);
      const email = 'ada@example.com';
      const created = '2020-03-05T12:00:00.000Z';
      fakeMembers([
        member({
          name: 'Ada Lovelace',
          email,
          status: 'paid',
          created_at: created,
          tiers: [tier({ name: 'Premium' }), tier({ name: 'Founding' })],
        }),
        member({ name: null, email: 'guest@example.com' }),
      ]);
      await renderAdminApp('/members', { labs: { admin7Design } });
      const ada = membersScreen.memberRow('Ada Lovelace');
      await expect.element(ada).toBeVisible();
      const name = membersScreen.link('Ada Lovelace').element().getBoundingClientRect();
      const address = ada.getByText(email).element().getBoundingClientRect();
      const cells = ada.getByRole('cell').elements();
      const status = cells[1];
      const date = cells.at(-1)!;
      if (admin7Design) {
        expect(address.left).toBeGreaterThan(name.right);
        expect(address.top).toBeLessThan(name.bottom);
        expect(status.textContent).toBe('Paid');
        expect(getComputedStyle(ada.getByText('Ada Lovelace').element()).fontSize).toBe('14px');
        expect(getComputedStyle(ada.getByText(email).element()).fontSize).toBe('13px');
        for (const cell of cells.slice(1)) {
          expect(getComputedStyle(cell).fontSize).toBe('13px');
        }
        expect(date.textContent).toBe('05 Mar 2020');
        expect(date.querySelector('time')?.dateTime).toBe(created);
      } else {
        expect(address.top).toBeGreaterThanOrEqual(name.bottom);
        expect(status.textContent).toContain('Premium, Founding');
        expect(date.textContent).toContain('ago');
      }
      await expect.element(membersScreen.link('guest@example.com')).toBeVisible();
      expect(
        membersScreen
          .memberRow('guest@example.com')
          .element()
          .querySelector('[data-testid=member-email]'),
      ).toBeNull();
    },
  );

  it('keeps tier names in the dedicated column in filtered views', async () => {
    await page.viewport(1600, 900);
    const premium = tier({ name: 'Premium' });
    fakeMembers([member({ name: 'Mia Chen', status: 'paid', tiers: [premium] })], {
      tiers: [premium, tier({ name: 'Gold' })],
    });
    const filter = `tier_id:['${premium.id}']`;
    await renderAdminApp(`/members?filter=${encodeURIComponent(filter)}`, {
      labs: { admin7Design: true },
    });
    const mia = membersScreen.memberRow('Mia Chen');
    await expect.element(mia).toBeVisible();
    await expect.element(mia.getByRole('cell').last()).toHaveTextContent('Premium');
    const status = mia.getByRole('cell').nth(1);
    await expect.element(status).toHaveTextContent('Paid');
    await page.viewport(1280, 800);
    await expect.element(status).toHaveTextContent('Paid');
  });

  it('displays the full Complimentary status without a tier name', async () => {
    fakeMembers([
      member({ name: 'Grace Hopper', status: 'comped', tiers: [tier({ name: 'Premium' })] }),
    ]);
    await renderAdminApp('/members', { labs: { admin7Design: true } });
    const status = membersScreen.memberRow('Grace Hopper').getByRole('cell').nth(1);
    await expect.element(status).toHaveTextContent('Complimentary');
    const label = status.getByText('Complimentary').element();
    expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
  });

  it('opens a member from the left row padding', async () => {
    const ada = member({ name: 'Ada Lovelace' });
    fakeMembers([ada]);
    fakeAdminEndpoint('GET', new RegExp(`^/members/${ada.id}/`), { members: [ada] });
    fakeAdminEndpoint('GET', /^\/members\/events\//, {
      events: [],
      meta: { pagination: { page: 1, limit: 5, pages: 1, total: 0, next: null, prev: null } },
    });
    await renderAdminApp('/members', { labs: { admin7Design: true } });

    const row = membersScreen.memberRow('Ada Lovelace');
    await expect.element(row).toBeVisible();
    await row.click({ position: { x: 8, y: 12 } });

    await expect.poll(currentRoute).toBe(`/members/${ada.id}?back=%2Fmembers`);
  });

  it.each(['light', 'dark'] as const)(
    'keeps the pinned cell aligned and highlighted with keyboard focus in %s mode',
    async (theme) => {
      await page.viewport(1440, 800);
      fakeMembers([member({ name: 'Ada Lovelace' }), member({ name: 'Grace Hopper' })]);
      await renderAdminApp('/members?filter=subscriptions.plan_interval:month', {
        labs: { admin7Design: true },
      });
      await sidebarScreen.selectAppearance(theme);
      const ada = membersScreen.memberRow('Ada Lovelace');
      const grace = membersScreen.memberRow('Grace Hopper');
      await expect.element(ada).toBeVisible();
      const memberHeader = membersScreen.pinnedHeaderCell('Member')!;
      const pinnedCell = grace.getByRole('cell').elements()[0];
      const originalBackground = getComputedStyle(pinnedCell).backgroundColor;
      const headerBackground = getComputedStyle(memberHeader).backgroundColor;
      const scroller = membersScreen.horizontalScrollElement()!;
      expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);

      scroller.scrollLeft = 160;
      await expect.poll(() => scroller.scrollLeft).toBeGreaterThan(0);
      await expect
        .poll(() =>
          Math.abs(
            pinnedCell.getBoundingClientRect().left - memberHeader.getBoundingClientRect().left,
          ),
        )
        .toBeLessThanOrEqual(1);
      membersScreen.link('Ada Lovelace').element().focus();
      await userEvent.keyboard('{Tab}');

      await expect
        .element(ada.getByRole('button', { name: 'Actions for Ada Lovelace' }))
        .toHaveFocus();
      await userEvent.keyboard('{Tab}');
      await expect.element(membersScreen.link('Grace Hopper')).toHaveFocus();
      expect(scroller.scrollLeft).toBeGreaterThan(0);
      await expect
        .poll(() => getComputedStyle(pinnedCell).backgroundColor)
        .not.toBe(originalBackground);
      expect(getComputedStyle(pinnedCell).backgroundColor).toBe(
        getComputedStyle(grace.element(), '::before').backgroundColor,
      );
      expect(getComputedStyle(memberHeader).backgroundColor).toBe(headerBackground);
    },
  );
});
