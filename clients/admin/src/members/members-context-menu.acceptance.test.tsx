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

  it('copies the email, opens the profile in a new tab and follows the member’s activity', async () => {
    const { target } = setup();
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    onTestFinished(() => {
      copy.mockRestore();
      open.mockRestore();
    });
    fakeAdminEndpoint('GET', `/members/${target.id}/`, { members: [target] });
    fakeAdminEndpoint('GET', /^\/members\/events\//, { events: [] });
    await renderAdminApp('/members', { labs });
    await choose('Copy email address');
    expect(copy).toHaveBeenCalledWith(target.email);
    await choose('Open in new tab');
    expect(open).toHaveBeenCalledWith(
      `#/members/${target.id}?back=%2Fmembers`,
      '_blank',
      'noopener',
    );
    await choose('View activity');
    await expect.poll(currentRoute).toBe(`/members-activity?member=${target.id}`);
  });

  it('offers the same commands from the row button and opens the clicked member’s impersonation link only on demand', async () => {
    const { target } = setup();
    const url = 'https://example.com/impersonate';
    const signin = fakeAdminEndpoint('GET', `/members/${target.id}/signin_urls/`, {
      member_signin_urls: [{ member_id: target.id, url }],
    });
    await renderAdminApp('/members', { labs });
    await ada().hover();
    await ada().getByRole('button', { name: 'Actions for Ada Lovelace' }).click();
    for (const action of [
      'Copy email address',
      'View activity',
      'Open in new tab',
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
