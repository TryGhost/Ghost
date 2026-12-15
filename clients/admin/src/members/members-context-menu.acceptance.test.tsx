import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  automation,
  currentRoute,
  fakeAdminEndpoint,
  fakeAdminStats,
  fakeLabelAutomations,
  fakeMembers,
  label,
  member,
  newsletter,
  renderAdminApp,
} from '@test-utils/acceptance';
import { membersScreen } from './members.screen';

const labs = { admin7Design: true };
const ada = () => membersScreen.memberRow('Ada Lovelace');
const dialog = (name: string) => page.getByRole('dialog', { name });
const menu = membersScreen.menuItem;

function setup(newsletters = [newsletter({ name: 'Weekly' })]) {
  fakeAdminStats.memberCount();
  fakeAdminStats.mrr();
  const vip = label({ name: 'VIP' });
  const reader = label({ name: 'Reader' });
  const target = member({
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    subscribed: true,
    newsletters,
  });
  const other = { ...member({ name: 'Grace Hopper' }), can_comment: false };
  fakeMembers([other, target], { labels: [vip, reader] });
  const full = { ...target, labels: [reader], subscriptions: [{ id: 'sub_1', status: 'active' }] };
  fakeAdminEndpoint('GET', `/members/${target.id}/?include=tiers`, { members: [full] });
  const save = fakeAdminEndpoint('PUT', new RegExp(`^/members/${target.id}/`), { members: [full] });
  return { target, other, save, reader, vip };
}

async function choose(action: string) {
  await ada().click({ button: 'right' });
  await menu(action).click();
}

describe('Member row actions', () => {
  it('offers only shared actions for a range and keeps it when the menu closes', async () => {
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    const first = member({ name: 'Ada Lovelace', subscribed: true });
    const second = { ...member({ name: 'Grace Hopper', subscribed: false }), can_comment: false };
    fakeMembers([first, second, member({ name: 'Third' })]);
    await renderAdminApp('/members', { labs });
    const grace = membersScreen.memberRow('Grace Hopper');
    await ada().click({ modifiers: ['ControlOrMeta'] });
    await grace.click({ modifiers: ['Shift'] });
    await ada().click({ button: 'right' });
    await expect.element(menu('Add label')).toBeVisible();
    await expect.element(menu(/Copy email/i)).not.toBeInTheDocument();
    await expect.element(menu('View activity')).not.toBeInTheDocument();
    await expect.element(menu(/commenting|Unsubscribe|Impersonate/i)).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.element(grace).toHaveAttribute('data-selected', 'true');
    await membersScreen.memberRow('Third').click({ button: 'right' });
    await expect.element(menu('View activity')).toBeVisible();
    await expect.element(ada()).not.toHaveAttribute('data-selected');
    await expect.element(grace).not.toHaveAttribute('data-selected');
  });

  it('scopes a bulk unsubscribe to the chosen IDs only', async () => {
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    const first = member({ name: 'Ada Lovelace', subscribed: true });
    const last = member({ name: 'Grace Hopper', subscribed: true });
    fakeMembers([first, member({ name: 'Unselected' }), last]);
    const edit = fakeAdminEndpoint('PUT', /^\/members\/bulk\/\?/, {
      bulk: { meta: { stats: { successful: 2, unsuccessful: 0 } } },
    });
    await renderAdminApp('/members', { labs });
    await ada().click({ modifiers: ['ControlOrMeta'] });
    await membersScreen.memberRow('Grace Hopper').click({ modifiers: ['ControlOrMeta'] });
    await choose('Unsubscribe');
    expect(edit.requests).toHaveLength(0);
    await membersScreen.dialog().getByRole('button', { name: 'Unsubscribe' }).click();
    await expect
      .poll(() => edit.lastRequest?.body)
      .toEqual({ bulk: { action: 'unsubscribe', meta: {} } });
    const params = new URL(edit.lastRequest!.url, location.origin).searchParams;
    expect(params.get('filter')).toBe(`id:['${first.id}','${last.id}']`);
    expect(params.has('all')).toBe(false);
    await expect.element(ada()).not.toHaveAttribute('data-selected');
  });

  it('backs up and deletes exactly the selected members and retains any failures', async () => {
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    const first = member({ name: 'Ada Lovelace' });
    const second = member({ name: 'Grace Hopper' });
    const other = member({ name: 'Unselected' });
    const backup = fakeAdminEndpoint('GET', /^\/members\/upload\//, () => 'email\n', {
      contentType: 'text/csv',
    });
    const remove = fakeAdminEndpoint('DELETE', /^\/members\/\?/, {
      meta: { stats: { successful: 1, unsuccessful: 1 }, unsuccessfulIds: [second.id] },
    });
    fakeMembers(() => (remove.requests.length ? [second, other] : [first, second, other]));
    await renderAdminApp('/members', { labs });
    const grace = membersScreen.memberRow('Grace Hopper');
    await ada().click({ modifiers: ['ControlOrMeta'] });
    await grace.click({ modifiers: ['Shift'] });
    await choose('Delete members');
    const confirm = membersScreen
      .dialog()
      .getByRole('button', { name: 'Download backup & delete members' });
    await expect.element(confirm).toBeVisible();
    expect(remove.requests).toHaveLength(0);
    await confirm.click();
    await expect.poll(() => remove.requests.length).toBe(1);
    for (const api of [backup, remove]) {
      const params = new URL(api.lastRequest!.url).searchParams;
      expect(params.get('filter')).toBe(`id:['${first.id}','${second.id}']`);
      expect(params.has('all')).toBe(false);
    }
    await expect.element(ada()).not.toBeInTheDocument();
    await expect.element(grace).toHaveAttribute('data-selected', 'true');
    await expect
      .element(membersScreen.memberRow('Unselected'))
      .not.toHaveAttribute('data-selected');
  });

  it('keeps the selection for retry when an edit partially succeeds', async () => {
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    fakeMembers([
      member({ name: 'Ada Lovelace', subscribed: true }),
      member({ name: 'Grace Hopper', subscribed: true }),
    ]);
    fakeAdminEndpoint('PUT', /^\/members\/bulk\/\?/, {
      bulk: { meta: { stats: { successful: 1, unsuccessful: 1 } } },
    });
    await renderAdminApp('/members', { labs });
    await expect.element(ada()).toBeVisible();
    await userEvent.keyboard('{Meta>}a{/Meta}');
    await choose('Unsubscribe');
    await membersScreen.dialog().getByRole('button', { name: 'Unsubscribe' }).click();
    await expect.element(page.getByText('Failed to unsubscribe members')).toBeVisible();
    await expect.element(ada()).toHaveAttribute('data-selected', 'true');
    await expect.element(membersScreen.dialog()).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(ada()).toHaveAttribute('data-selected', 'true');
    await expect
      .element(membersScreen.memberRow('Grace Hopper'))
      .toHaveAttribute('data-selected', 'true');
  });

  it('leaves the previous list design alone', async () => {
    setup();
    await renderAdminApp('/members', { labs: { admin7Design: false } });
    await ada().click({ button: 'right' });
    await expect.element(menu('Copy email address')).not.toBeInTheDocument();
    await expect.element(ada().getByRole('button')).not.toBeInTheDocument();
  });

  it('closes the menu when a refresh replaces the member at the same row index', async () => {
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
    let rows = [member({ name: 'Ada Lovelace' })];
    fakeMembers(() => rows);
    const { queryClient } = await renderAdminApp('/members', { labs });
    await ada().click({ button: 'right' });
    await expect.element(menu('Delete member')).toBeVisible();

    rows = [member({ name: 'Grace Hopper' })];
    await queryClient.invalidateQueries({ queryKey: ['MembersResponseType'] });
    await expect.element(membersScreen.memberRow('Grace Hopper')).toBeVisible();
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  it('copies the email and follows the member’s activity', async () => {
    const { target } = setup();
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    onTestFinished(() => {
      copy.mockRestore();
    });
    fakeAdminEndpoint('GET', `/members/${target.id}/`, { members: [target] });
    fakeAdminEndpoint('GET', /^\/members\/events\//, { events: [] });
    await renderAdminApp('/members', { labs });
    await choose('Copy email address');
    expect(copy).toHaveBeenCalledWith(target.email);
    await choose('View activity');
    await expect.poll(currentRoute).toBe(`/members-activity?member=${target.id}`);
  });

  it('opens the clicked member’s impersonation link only on demand', async () => {
    const { target } = setup();
    const url = 'https://example.com/impersonate';
    const signin = fakeAdminEndpoint('GET', `/members/${target.id}/signin_urls/`, {
      member_signin_urls: [{ member_id: target.id, url }],
    });
    await renderAdminApp('/members', { labs });
    await ada().hover();
    await expect(ada().getByRole('button')).toHaveCount(0);
    await ada().click({ button: 'right' });
    await expect(menu('Open in new tab')).toHaveCount(0);
    for (const action of [
      'Copy email address',
      'View activity',
      'Edit labels',
      'Unsubscribe',
      'Sign out of all devices',
      'Disable commenting',
      'Delete member',
    ]) {
      await expect.element(menu(action)).toBeVisible();
    }
    expect(signin.requests).toHaveLength(0);
    await menu('Impersonate').click();
    await expect.element(page.getByLabelText('Signin link')).toHaveValue(url);
    await expect.element(dialog('Impersonate member')).toMatchTextContent(target.email);
    expect(signin.requests).toHaveLength(1);
    expect(currentRoute()).toBe('/members');
  });

  it('asks before ending the clicked member’s sessions', async () => {
    const { target } = setup();
    const logout = fakeAdminEndpoint('DELETE', `/members/${target.id}/sessions/`, null, {
      status: 204,
    });
    await renderAdminApp('/members', { labs });
    await choose('Sign out of all devices');
    const confirm = page.getByRole('alertdialog');
    await expect.element(confirm).toMatchTextContent('Ada Lovelace');
    expect(logout.requests).toHaveLength(0);
    await confirm.getByRole('button', { name: 'Sign out' }).click();
    await expect.poll(() => logout.requests.length).toBe(1);
  });

  it('offers the profile’s hide-comments option and handles the reverse action for a disabled member', async () => {
    const { target, other } = setup();
    const disable = fakeAdminEndpoint('POST', `/members/${target.id}/commenting/disable`, {
      members: [target],
    });
    const enable = fakeAdminEndpoint('POST', `/members/${other.id}/commenting/enable`, {
      members: [other],
    });
    await renderAdminApp('/members', { labs });
    await choose('Disable commenting');
    const confirm = dialog('Disable commenting');
    await confirm.getByRole('switch').click();
    expect(disable.requests).toHaveLength(0);
    await confirm.getByRole('button', { name: 'Disable commenting' }).click();
    await expect.element(confirm).not.toBeInTheDocument();
    expect(disable.requests[0].body).toMatchObject({ hide_comments: true });
    await membersScreen.memberRow('Grace Hopper').click({ button: 'right' });
    await expect.element(menu('Unsubscribe')).not.toBeInTheDocument();
    await menu('Enable commenting').click();
    await expect.poll(() => enable.requests.length).toBe(1);
  });

  it('unsubscribes only the clicked member and leaves the paid subscription untouched', async () => {
    const { save, target } = setup();
    await renderAdminApp('/members', { labs });
    await choose('Unsubscribe');
    const confirm = dialog('Unsubscribe member');
    await expect.element(confirm).toMatchTextContent('ada@example.com');
    expect(save.requests).toHaveLength(0);
    await confirm.getByRole('button', { name: 'Unsubscribe' }).click();
    await expect
      .poll(() => save.requests[0]?.body)
      .toEqual({ members: [{ id: target.id, newsletters: [] }] });
  });

  it('preserves the other subscriptions when one newsletter is selected', async () => {
    const weekly = newsletter({ name: 'Weekly' });
    const { save, target } = setup([weekly, newsletter({ name: 'Daily' })]);
    await renderAdminApp('/members', { labs });
    await choose('Unsubscribe');
    const confirm = dialog('Unsubscribe member');
    await confirm.getByRole('radio', { name: /selected newsletters/ }).click();
    await confirm.getByRole('textbox').click();
    await confirm.getByRole('option', { name: 'Daily' }).click();
    await confirm.getByRole('heading').click();
    await confirm.getByRole('button', { name: 'Unsubscribe' }).click();
    await expect
      .poll(() => save.requests[0]?.body)
      .toEqual({ members: [{ id: target.id, newsletters: [{ id: weekly.id }] }] });
  });

  it('returns keyboard focus to the member after dismissing the dialog', async () => {
    setup();
    await renderAdminApp('/members', { labs });
    const link = membersScreen.link('Ada Lovelace');
    await expect.element(link).toBeVisible();
    link.element().focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    await menu('Delete member').click();
    const confirm = dialog('Delete member account');
    await expect.element(confirm).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(link).toHaveFocus();
  });

  it('reads current subscriptions, resets cancellation on dismissal and stays in the filtered list on delete', async () => {
    const { target } = setup();
    const remove = fakeAdminEndpoint('DELETE', `/members/${target.id}/?cancel=true`, null, {
      status: 204,
    });
    const route = '/members?filter=status:free';
    await renderAdminApp(route, { labs });
    await choose('Delete member');
    const confirm = dialog('Delete member account');
    await confirm.getByRole('switch').click();
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(remove.requests).toHaveLength(0);
    await choose('Delete member');
    await expect.element(confirm.getByRole('switch')).not.toBeChecked();
    await confirm.getByRole('switch').click();
    await confirm.getByRole('button', { name: 'Delete member + Cancel subscription' }).click();
    await expect.element(confirm).not.toBeInTheDocument();
    expect(remove.requests).toHaveLength(1);
    expect(currentRoute()).toBe(route);
  });

  it('preserves current labels and confirms enrollment before saving added labels', async () => {
    const { target, save, vip, reader } = setup();
    fakeLabelAutomations([
      { automation: automation({ name: 'VIP welcome', status: 'active' }), label: vip },
    ]);
    fakeAdminEndpoint('GET', `/members/${target.id}/automation-enrollments/`, {
      automation_enrollments: [],
    });
    await renderAdminApp('/members', {
      labs: { ...labs, automations: true, automationsLeadMagnets: true },
    });
    await choose('Edit labels');
    const edit = dialog('Edit labels');
    await edit.getByRole('combobox').click();
    await page.getByRole('option', { name: /^VIP\s/ }).click();
    await edit.getByRole('heading').click();
    await edit.getByRole('button', { name: 'Save' }).click();
    const confirm = dialog('Save changes?');
    await expect.element(confirm).toMatchTextContent('VIP welcome');
    expect(save.requests).toHaveLength(0);
    await confirm.getByRole('button', { name: 'Save' }).click();
    await expect
      .poll(() => save.requests[0]?.body)
      .toEqual({
        members: [
          { id: target.id, labels: [reader, vip].map(({ name, slug }) => ({ name, slug })) },
        ],
      });
  });
});
