import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { fakeAdminEndpoint, renderAdminApp, segmentFixture } from '@test-utils/acceptance';
import type { AutomationDetail } from '@tryghost/admin-x-framework/api/automations';
import { buildTriggerRules } from './utils/trigger-rules';
import { detail } from './run-history.test-utils';

const picker = () =>
  page.getByRole('combobox', { name: 'Triggered when a member enters this segment:' });
const hint = () => page.getByText('Turn off automation to edit trigger', { exact: true });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const confirm = (name: string) =>
  page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click();

function serve() {
  const vips = segmentFixture({
    id: '64b6f7b7c8f1a2b3c4d5e6f1',
    name: 'VIPs',
    filter: 'status:paid',
  });
  const free = segmentFixture({
    id: '64b6f7b7c8f1a2b3c4d5e6f2',
    name: 'Free members',
    filter: 'status:free',
  });
  const automation: AutomationDetail = {
    ...detail('first'),
    status: 'active',
    trigger_rules: buildTriggerRules({ triggerType: 'segment_entered', segmentId: vips.id }),
  };
  fakeAdminEndpoint('GET', '/automations/first/', { automations: [automation] });
  fakeAdminEndpoint('GET', '/segments/', { segments: [vips, free] });
  const save = fakeAdminEndpoint('PUT', '/automations/first/', ({ body }) => ({
    automations: [
      { ...automation, ...(body as { automations: Partial<AutomationDetail>[] }).automations[0] },
    ],
  }));
  return { vips, free, automation, save };
}

const render = () =>
  renderAdminApp('/automations/first', {
    labs: { automations: true, automationsSegments: true },
  });

describe('Live automation segment trigger', () => {
  it('unlocks only after turning off, saves a replacement on publish, and locks again', async () => {
    const { vips, free, automation, save } = serve();
    await render();
    await expect.element(picker()).toHaveTextContent(vips.name);
    await expect.element(picker()).toBeDisabled();
    await expect
      .element(picker())
      .toHaveAccessibleDescription(
        'Segment membership is checked every 24 hours. Turn off automation to edit trigger',
      );
    await expect.element(hint()).toBeVisible();
    await page.getByText('Triggered when a member enters this segment:', { exact: true }).click();
    await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();

    await button('Turn off').click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
    await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument();
    await expect.element(picker()).toBeDisabled();
    expect(save.requests).toHaveLength(0);

    await button('Turn off').click();
    await confirm('Turn off');
    await expect.element(picker()).toBeEnabled();
    await expect.element(hint()).not.toBeInTheDocument();
    expect(save.lastRequest?.body).toMatchObject({
      automations: [{ status: 'inactive', trigger_rules: automation.trigger_rules }],
    });

    await picker().click();
    await page.getByRole('option', { name: free.name, exact: true }).click();
    await expect.element(picker()).toHaveTextContent(free.name);
    expect(save.requests).toHaveLength(1);

    await button('Publish').click();
    await confirm('Publish');
    await expect.element(picker()).toBeDisabled();
    await expect.element(picker()).toHaveTextContent(free.name);
    await expect.element(hint()).toBeVisible();
    expect(save.requests).toHaveLength(2);
    expect(save.lastRequest?.body).toMatchObject({
      automations: [
        {
          status: 'active',
          trigger_rules: buildTriggerRules({ triggerType: 'segment_entered', segmentId: free.id }),
        },
      ],
    });
    await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
  });
});
