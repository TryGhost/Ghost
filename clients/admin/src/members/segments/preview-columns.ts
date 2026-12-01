import type { Member } from '@tryghost/admin-x-framework/api/members';
import { formatNumber, formatPercentage } from '@tryghost/shade/utils';
import moment from 'moment-timezone';
import {
  type MemberActiveColumnOptions,
  getMemberActiveColumns,
} from '@/members/member-query-params';
import type { FilterPredicate } from '@/shared/filters';

const MAX_COLUMNS = 2;

export interface PreviewColumn {
  key: string;
  label: string;
  isFigure?: boolean;
  /** What stands in for a missing value, as the members list has it. A dash if left out. */
  emptyText?: string;
  getValue: (member: Member, timezone: string) => string | null;
}

export const STATUS_LABELS: Record<Member['status'], string> = {
  free: 'Free',
  paid: 'Paid',
  comped: 'Complimentary',
  gift: 'Gift',
};

const formatDate = (date: string | null | undefined, timezone: string) =>
  date ? moment.tz(date, timezone).format('D MMM YYYY') : null;

const formatFigure = (figure: number | null | undefined) =>
  figure === null || figure === undefined ? null : formatNumber(figure);

const STATUS_COLUMN: PreviewColumn = {
  key: 'status',
  label: 'Status',
  getValue: (member) => STATUS_LABELS[member.status],
};

// What the members list shows in its fixed columns, or not at all.
const PREVIEW_ONLY_COLUMNS: Record<string, PreviewColumn | undefined> = {
  status: STATUS_COLUMN,
  email: { key: 'email', label: 'Email', getValue: (member) => member.email ?? null },
  created_at: {
    key: 'created_at',
    label: 'Created',
    getValue: (member, timezone) => formatDate(member.created_at, timezone),
  },
  last_seen_at: {
    key: 'last_seen_at',
    label: 'Last seen',
    getValue: (member, timezone) => formatDate(member.last_seen_at, timezone),
  },
  email_open_rate: {
    key: 'email_open_rate',
    label: 'Open rate',
    isFigure: true,
    emptyText: 'N/A',
    getValue: ({ email_open_rate: rate }) =>
      rate === null || rate === undefined ? null : formatPercentage(rate / 100),
  },
  email_count: {
    key: 'email_count',
    label: 'Emails sent',
    isFigure: true,
    getValue: (member) => formatFigure(member.email_count),
  },
  email_opened_count: {
    key: 'email_opened_count',
    label: 'Emails opened',
    isFigure: true,
    getValue: (member) => formatFigure(member.email_opened_count),
  },
};

/**
 * The columns that show what the members were filtered by, as the members list does, in the order
 * of the filters. Their status, where none of the filters has a column.
 */
export function getPreviewColumns(
  filters: FilterPredicate[],
  options: MemberActiveColumnOptions,
): PreviewColumn[] {
  const columns = new Map<string, PreviewColumn>();

  for (const filter of filters) {
    const own = PREVIEW_ONLY_COLUMNS[filter.field];
    if (own) {
      columns.set(own.key, own);
      continue;
    }
    for (const { key, label, getValue } of getMemberActiveColumns([filter], options)) {
      columns.set(key, {
        key,
        label,
        getValue: (member, timezone) => getValue(member, timezone)?.text ?? null,
      });
    }
  }

  return columns.size > 0 ? [...columns.values()].slice(0, MAX_COLUMNS) : [STATUS_COLUMN];
}
