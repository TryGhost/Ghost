import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import {
  automation,
  fakeAdminEndpoint,
  fakeAutomations,
  renderAdminApp,
  segmentFixture,
} from '@test-utils/acceptance';
import type { AutomationDetail } from '@tryghost/admin-x-framework/api/automations';
import { detail } from './run-history.test-utils';

const picker = () =>
  page.getByRole('combobox', { name: 'Triggered when a member enters this segment:' });
const button = (name: string) => page.getByRole('button', { name, exact: true });

describe('Deleted automation trigger segment', () => {
  it('shows the deleted segment on reopening and requires a replacement before publishing', async () => {
    const replacement = segmentFixture({
      id: '64b6f7b7c8f1a2b3c4d5e6f9',
      name: 'Replacement segment',
      filter: 'status:free',
    });
    const original: AutomationDetail = {
      ...detail('first'),
      name: 'Recoverable automation',
      trigger_rules: [
        {
          trigger_type: 'segment_entered',
          segment_id: null,
          scope: null,
          product_id: null,
          direction: null,
        },
      ],
    };
    let saved = original;
    fakeAutomations([automation({ id: 'first', name: original.name, status: 'inactive' })]);
    fakeAdminEndpoint('GET', '/segments/', { segments: [replacement] });
    fakeAdminEndpoint('GET', '/automations/first/', () => ({ automations: [saved] }));
    const update = fakeAdminEndpoint('PUT', '/automations/first/', ({ body }) => {
      saved = { ...saved, ...(body as { automations: AutomationDetail[] }).automations[0] };
      return { automations: [saved] };
    });
    await renderAdminApp('/automations/first', {
      labs: { automations: true, automationsSegments: true },
    });
    await expect.element(picker()).toHaveTextContent('(segment deleted)');
    await expect.element(picker()).toHaveAttribute('aria-invalid', 'true');
    await expect
      .element(page.getByText('Select a different segment', { exact: true }))
      .toBeVisible();
    await button('Publish').click();
    expect(update.requests).toHaveLength(0);
    await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument();

    await picker().click();
    await page.getByRole('option', { name: replacement.name, exact: true }).click();
    await expect.element(picker()).toHaveTextContent(replacement.name);
    await expect.element(picker()).not.toHaveAttribute('aria-invalid');
    await expect
      .element(page.getByText('Select a different segment', { exact: true }))
      .not.toBeInTheDocument();
    await button('Save').click();
    await expect.poll(() => update.requests.length).toBe(1);
    expect(saved.trigger_rules).toEqual([
      {
        trigger_type: 'segment_entered',
        segment_id: replacement.id,
        scope: null,
        product_id: null,
        direction: null,
      },
    ]);

    await button('Publish').click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Publish', exact: true })
      .click();
    await expect.poll(() => update.requests.length).toBe(2);
    await expect.element(button('Published')).toBeVisible();
    expect(saved.status).toBe('active');
  });
});
