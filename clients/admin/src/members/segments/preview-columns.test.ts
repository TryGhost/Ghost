import type { Member } from '@tryghost/admin-x-framework/api/members';
import { describe, expect, it } from 'vitest';
import type { FilterPredicate } from '@/shared/filters';
import { getPreviewColumns } from './preview-columns';

const filtersOn = (...fields: string[]): FilterPredicate[] =>
  fields.map((field) => ({ id: field, field, operator: 'is', values: ['x'] }));

const keysFor = (...fields: string[]) =>
  getPreviewColumns(filtersOn(...fields), {}).map(({ key }) => key);

const valueFor = (field: string, member: Partial<Member>) =>
  getPreviewColumns(filtersOn(field), {})[0].getValue(member as Member, 'Europe/London');

describe('getPreviewColumns', () => {
  it('shows the first two filters that have a column, in order', () => {
    expect(keysFor('subscriptions.plan_interval', 'status', 'label')).toEqual([
      'subscriptions.plan_interval',
      'status',
    ]);
    expect(keysFor('opened_emails.post_id', 'last_seen_at')).toEqual(['last_seen_at']);
  });

  it('shows a field filtered twice once', () => {
    expect(keysFor('created_at', 'created_at', 'label')).toEqual(['created_at', 'labels']);
  });

  it('falls back to the status when no filter has a column', () => {
    expect(keysFor('opened_emails.post_id')).toEqual(['status']);
  });

  it('reads the values the members list does not show in a column', () => {
    // Already the next day on the site.
    expect(valueFor('last_seen_at', { last_seen_at: '2026-07-01T23:30:00.000Z' })).toBe(
      '2 Jul 2026',
    );
    expect(valueFor('email_open_rate', { email_open_rate: 49 })).toBe('49%');
    expect(valueFor('email_count', { email_count: 1234 })).toBe('1,234');
    expect(valueFor('status', { status: 'comped' })).toBe('Complimentary');
  });

  it('has no value for what a member lacks', () => {
    expect(valueFor('last_seen_at', { last_seen_at: null })).toBeNull();
    expect(valueFor('email_open_rate', { email_open_rate: null })).toBeNull();
    expect(valueFor('email_count', {})).toBeNull();
  });
});
