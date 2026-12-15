import { ListRowMenu, ListRowMenuButton, type ListRowAction } from '@/shared/list-row-menu';
import moment from 'moment-timezone';
import { useListNow } from '@/shared/list-clock-context';
import { formatListDate } from '@/shared/list-date';

import { Avatar, TableCell, TableRow, RowPrimaryAction } from '@tryghost/shade/components';
import { type Member } from '@tryghost/admin-x-framework/api/members';
import { buildMemberDetailPath } from '@/members/member-detail-hash';
import { memberAvatarProps } from '@/members/member-format';
import { cn, formatPercentage } from '@tryghost/shade/utils';
import type { MemberActiveColumn } from '@/members/member-query-params';
import { forwardRef, type CSSProperties } from 'react';
import { Link } from '@tryghost/admin-x-framework';
import type { MemberTableColumnStyles } from './member-table-layout';

const PINNED_EDGE_FADE_POSITION_STYLE = {
  left: '100%',
} as CSSProperties;

// --- Helpers ---

function formatLocation(geolocation: Member['geolocation']): {
  text: string;
  isKnown: boolean;
} {
  if (!geolocation) {
    return { text: 'Unknown', isKnown: false };
  }

  try {
    const parsed = JSON.parse(geolocation) as {
      country?: string;
      region?: string;
      country_code?: string;
    };

    if (!parsed.country) {
      return { text: 'Unknown', isKnown: false };
    }

    // For US, show "State, US"
    if (parsed.country_code === 'US' && parsed.region) {
      return { text: `${parsed.region}, US`, isKnown: true };
    }

    return { text: parsed.country, isKnown: true };
  } catch {
    return { text: 'Unknown', isKnown: false };
  }
}

function getStatusLabel(status: Member['status']): string {
  switch (status) {
    case 'paid':
      return 'Paid';
    case 'comped':
      return 'Complimentary';
    case 'gift':
      return 'Gift';
    default:
      return 'Free';
  }
}

function isModifiedClick(
  event: Pick<
    React.MouseEvent<HTMLElement>,
    'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'
  >,
) {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

function openMemberInNewTab(memberId: string, backPath?: string) {
  window.open(`#${buildMemberDetailPath(memberId, backPath)}`, '_blank', 'noopener');
}

// --- Sub-components ---

function MembersListItemName({
  inline,
  showMenu,
  item,
  backPath,
  onClick,
}: {
  inline: boolean;
  showMenu: boolean;
  item: Member;
  backPath?: string;
  onClick?: (memberId: string) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar className="size-8 min-w-8" {...memberAvatarProps(item)} src={item.avatar_image} />
      <div className={cn('min-w-0', inline && 'flex flex-1 items-baseline gap-2.5')}>
        <RowPrimaryAction asChild>
          <Link
            className={cn(
              'block min-w-0 cursor-pointer',
              inline && item.name && item.email && 'max-w-[65%] shrink-0',
            )}
            to={buildMemberDetailPath(item.id, backPath)}
            onClick={
              onClick
                ? (e) => {
                    if (isModifiedClick(e)) {
                      e.stopPropagation();
                      return;
                    }
                    e.preventDefault();
                    e.stopPropagation();
                    onClick(item.id);
                  }
                : undefined
            }
          >
            <span className={cn('block truncate text-md', inline ? 'font-[550]' : 'font-semibold')}>
              {item.name || item.email || 'Anonymous'}
            </span>
          </Link>
        </RowPrimaryAction>
        {item.name && item.email && (
          <div
            className={cn('truncate text-base text-muted-foreground', inline && 'relative z-10')}
            data-testid="member-email"
            title={inline ? item.email : undefined}
          >
            {item.email}
          </div>
        )}
      </div>
      {showMenu && (
        <ListRowMenuButton label={`Actions for ${item.name || item.email || 'Anonymous'}`} />
      )}
    </div>
  );
}

function MembersListItemStatus({ status, tiers }: Pick<Member, 'status' | 'tiers'>) {
  const tierNames = tiers?.map((t) => t.name).join(', ');
  return (
    <>
      <div className="truncate">{getStatusLabel(status)}</div>
      {tierNames && <div className="truncate text-sm text-muted-foreground">{tierNames}</div>}
    </>
  );
}

function MembersListItemOpenRate({ emailOpenRate }: { emailOpenRate: number | null | undefined }) {
  const isKnown = emailOpenRate !== null && emailOpenRate !== undefined;
  return (
    <div className={cn(isKnown ? 'text-foreground' : 'text-muted-foreground')}>
      {isKnown ? formatPercentage(emailOpenRate / 100) : 'N/A'}
    </div>
  );
}

function MembersListItemLocation({ geolocation }: { geolocation: Member['geolocation'] }) {
  const location = formatLocation(geolocation);

  return (
    <div className={cn('truncate', location.isKnown ? 'text-foreground' : 'text-muted-foreground')}>
      {location.text}
    </div>
  );
}

function MemberListDate({
  date,
  timezone,
  inline,
}: {
  date: string;
  timezone: string;
  inline: boolean;
}) {
  const now = useListNow();
  const local = moment.tz(date, timezone);
  if (!inline) {
    return (
      <div>
        <div>{local.format('D MMM YYYY')}</div>
        <div className="text-muted-foreground">{moment(date).fromNow()}</div>
      </div>
    );
  }

  return (
    <time
      className="whitespace-nowrap tabular-nums"
      dateTime={date}
      title={local.format('D MMM YYYY, HH:mm z')}
    >
      {formatListDate(date, { timezone, now })}
    </time>
  );
}

function MembersListItemDynamicColumn({
  column,
  member,
  timezone,
  inline,
}: {
  column: MemberActiveColumn;
  member: Member;
  timezone: string;
  inline: boolean;
}) {
  const value = column.getValue(member);
  if (!value) {
    return <span className="text-muted-foreground">-</span>;
  }
  if ('date' in value) {
    return <MemberListDate date={value.date} inline={inline} timezone={timezone} />;
  }

  // A native title keeps long values readable without a tooltip per virtualized cell.
  return (
    <div className="truncate" title={value.text}>
      {value.text}
    </div>
  );
}

// --- Main component ---

interface MembersListItemProps {
  actions: ListRowAction[];
  onAction: (trigger: HTMLElement) => void;
  admin7Design: boolean;
  item: Member;
  activeColumns: MemberActiveColumn[];
  backPath?: string;
  columnStyles: MemberTableColumnStyles;
  showPinnedEdge: boolean;
  showEmailOpenRate: boolean;
  timezone: string;
  onClick: (memberId: string) => void;
}

const MembersListItem = forwardRef<
  HTMLTableRowElement,
  MembersListItemProps & Omit<React.HTMLAttributes<HTMLTableRowElement>, 'onClick'>
>(function MembersListItem(
  {
    item,
    actions,
    onAction,
    admin7Design,
    activeColumns,
    backPath,
    columnStyles,
    showPinnedEdge,
    showEmailOpenRate,
    timezone,
    onClick,
    ...props
  },
  ref,
) {
  const handleRowClick = (event: React.MouseEvent<HTMLTableRowElement>) => {
    if (event.target instanceof Element && event.target.closest('[data-row-secondary]')) {
      return;
    }
    if (isModifiedClick(event)) {
      openMemberInNewTab(item.id, backPath);
      return;
    }

    onClick(item.id);
  };
  const handleRowAuxClick = (event: React.MouseEvent<HTMLTableRowElement>) => {
    if (event.button !== 1) {
      return;
    }

    event.preventDefault();
    openMemberInNewTab(item.id, backPath);
  };

  return (
    <ListRowMenu key={item.id} actions={actions} onAction={onAction}>
      <TableRow
        {...props}
        ref={ref}
        className={cn(
          'group cursor-pointer text-base max-[1440px]:border-b-border max-[1440px]:[--table-row-hover:transparent]',
          admin7Design ? 'h-(--list-table-row-height) [&>td]:py-2' : 'max-[1440px]:[&>td]:py-4',
          props.className,
        )}
        data-testid="members-list-item"
        onAuxClick={handleRowAuxClick}
        onClick={handleRowClick}
      >
        <TableCell
          className={cn(
            admin7Design && 'max-w-0',
            'min-w-0 bg-background px-4 py-3 group-hover:bg-table-row-hover max-[1440px]:group-hover:bg-background max-sm:shade-row-end max-sm:!w-full max-sm:!min-w-0 max-sm:pe-(--list-row-padding-inline) min-[1440px]:sticky min-[1440px]:left-0 min-[1440px]:z-20',
          )}
          data-row-pinned
        >
          <MembersListItemName
            backPath={backPath}
            inline={admin7Design}
            item={item}
            showMenu={actions.length > 0}
            onClick={onClick}
          />
          {showPinnedEdge && (
            <>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-px hidden w-[24px] group-hover:opacity-0 min-[1440px]:block"
                data-row-pinned-fade="normal"
                style={{
                  ...PINNED_EDGE_FADE_POSITION_STYLE,
                  background:
                    'linear-gradient(to right, var(--background) 0px, color-mix(in hsl, var(--background) 78%, transparent) 6px, color-mix(in hsl, var(--background) 28%, transparent) 16px, transparent 24px)',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-px hidden w-[24px] opacity-0 group-hover:opacity-100 min-[1440px]:block"
                data-row-pinned-fade="highlight"
                style={{
                  ...PINNED_EDGE_FADE_POSITION_STYLE,
                  background:
                    'linear-gradient(to right, var(--table-row-hover) 0px, color-mix(in hsl, var(--table-row-hover) 78%, transparent) 6px, color-mix(in hsl, var(--table-row-hover) 28%, transparent) 16px, transparent 24px)',
                }}
              />
            </>
          )}
        </TableCell>
        <TableCell
          className="hidden px-4 py-3 max-[1440px]:pe-(--list-row-padding-inline) sm:table-cell sm:max-[1440px]:shade-row-end lg:max-[1440px]:!w-[120px] lg:max-[1440px]:!min-w-0"
          style={columnStyles.status}
        >
          <MembersListItemStatus
            status={item.status}
            tiers={admin7Design ? undefined : item.tiers}
          />
        </TableCell>
        {showEmailOpenRate && (
          <TableCell
            className={cn(
              'hidden px-4 py-3 min-[1024px]:table-cell lg:max-[1440px]:!w-[100px] lg:max-[1440px]:!min-w-0',
              admin7Design && 'tabular-nums',
            )}
            style={columnStyles.openRate}
          >
            <MembersListItemOpenRate emailOpenRate={item.email_open_rate} />
          </TableCell>
        )}
        <TableCell
          className="hidden px-4 py-3 lg:max-[1440px]:!w-[140px] lg:max-[1440px]:!min-w-0 min-[1200px]:table-cell"
          style={columnStyles.location}
        >
          <MembersListItemLocation geolocation={item.geolocation} />
        </TableCell>
        <TableCell
          className="hidden px-4 py-3 min-[1440px]:table-cell"
          style={columnStyles.created}
        >
          <MemberListDate
            date={item.created_at}
            inline={admin7Design}
            timezone={admin7Design ? timezone : 'UTC'}
          />
        </TableCell>
        {activeColumns.map((col) => (
          <TableCell
            key={col.key}
            className="hidden px-4 py-3 min-[1440px]:table-cell"
            style={columnStyles.dynamic}
          >
            <MembersListItemDynamicColumn
              column={col}
              inline={admin7Design}
              member={item}
              timezone={timezone}
            />
          </TableCell>
        ))}
      </TableRow>
    </ListRowMenu>
  );
});

export default MembersListItem;
export {
  MembersListItemName,
  MembersListItemStatus,
  MembersListItemOpenRate,
  MembersListItemLocation,
  MemberListDate,
  MembersListItemDynamicColumn,
};
