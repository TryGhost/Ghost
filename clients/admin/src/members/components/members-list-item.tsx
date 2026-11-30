import moment from 'moment-timezone';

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
  item,
  backPath,
  onClick,
}: {
  item: Member;
  backPath?: string;
  onClick?: (memberId: string) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar className="size-8 min-w-8" {...memberAvatarProps(item)} src={item.avatar_image} />
      <div className="min-w-0">
        <RowPrimaryAction asChild>
          <Link
            className="block min-w-0 cursor-pointer"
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
            <span className="block truncate text-md font-semibold">
              {item.name || item.email || 'Anonymous'}
            </span>
          </Link>
        </RowPrimaryAction>
        {item.name && item.email && (
          <div className="truncate text-muted-foreground" data-testid="member-email">
            {item.email}
          </div>
        )}
      </div>
    </div>
  );
}

function MembersListItemStatus({
  status,
  tiers,
}: {
  status: Member['status'];
  tiers?: Member['tiers'];
}) {
  const tierNames = tiers?.map((t) => t.name).join(', ');
  return (
    <div className="flex min-w-0 justify-start">
      <div className="min-w-0">
        <div className="truncate">{getStatusLabel(status)}</div>
        {tierNames && <div className="truncate text-sm text-muted-foreground">{tierNames}</div>}
      </div>
    </div>
  );
}

function MembersListItemOpenRate({ emailOpenRate }: { emailOpenRate: number | null | undefined }) {
  const isKnown = emailOpenRate !== null && emailOpenRate !== undefined;
  return (
    <div className={cn('text-base', isKnown ? 'text-foreground' : 'text-muted-foreground')}>
      {isKnown ? formatPercentage(emailOpenRate / 100) : 'N/A'}
    </div>
  );
}

function MembersListItemLocation({ geolocation }: { geolocation: Member['geolocation'] }) {
  const location = formatLocation(geolocation);

  return (
    <div
      className={cn(
        'truncate text-base',
        location.isKnown ? 'text-foreground' : 'text-muted-foreground',
      )}
    >
      {location.text}
    </div>
  );
}

function MembersListItemCreated({ createdAt }: { createdAt: string }) {
  return (
    <div>
      <div className="text-base">{moment.utc(createdAt).format('D MMM YYYY')}</div>
      <div className="text-base text-muted-foreground">{moment.utc(createdAt).fromNow()}</div>
    </div>
  );
}

function MembersListItemDynamicColumn({
  column,
  member,
  timezone,
}: {
  column: MemberActiveColumn;
  member: Member;
  timezone: string;
}) {
  const value = column.getValue(member, timezone);

  if (!value) {
    return <span className="text-base text-muted-foreground">-</span>;
  }

  return (
    <div className="min-w-0">
      {/* A dynamic column holds whatever a publisher collected, so its value has no
                length a column width can be sized to — an address routinely outruns the
                cell. The native title is the fallback for reading one in full: no cost per
                row, which a tooltip component would have across a virtualised list. */}
      <div className="truncate text-base" title={value.text}>
        {value.text}
      </div>
      {value.subtext && (
        <div className="truncate text-base text-muted-foreground" title={value.subtext}>
          {value.subtext}
        </div>
      )}
    </div>
  );
}

// --- Main component ---

interface MembersListItemProps {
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
    <TableRow
      {...props}
      ref={ref}
      className={cn(
        'group cursor-pointer in-data-[admin7-mobile=true]:max-[1440px]:border-b-border in-data-[admin7-mobile=true]:max-[1440px]:[--table-row-hover:transparent] in-data-[admin7-mobile=true]:max-[1440px]:[&>td]:py-4',
        props.className,
      )}
      data-testid="members-list-item"
      onAuxClick={handleRowAuxClick}
      onClick={handleRowClick}
    >
      <TableCell
        className={cn(
          'min-w-0 bg-background px-4 py-3 group-hover:bg-table-row-hover in-data-[admin7-mobile=true]:max-[1440px]:ps-0 in-data-[admin7-mobile=true]:max-[1440px]:group-hover:bg-background max-sm:shade-row-end max-sm:!w-full max-sm:!min-w-0 in-data-[admin7-mobile=true]:max-sm:pe-0 in-data-[admin7-mobile=false]:lg:sticky in-data-[admin7-mobile=false]:lg:left-0 in-data-[admin7-mobile=false]:lg:z-20 in-data-[admin7-mobile=true]:min-[1440px]:sticky in-data-[admin7-mobile=true]:min-[1440px]:left-0 in-data-[admin7-mobile=true]:min-[1440px]:z-20',
        )}
        data-row-pinned
      >
        <MembersListItemName backPath={backPath} item={item} onClick={onClick} />
        {showPinnedEdge && (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-px hidden w-[24px] group-hover:opacity-0 in-data-[admin7-mobile=false]:lg:block in-data-[admin7-mobile=true]:min-[1440px]:block"
              data-row-pinned-fade="normal"
              style={{
                ...PINNED_EDGE_FADE_POSITION_STYLE,
                background:
                  'linear-gradient(to right, var(--background) 0px, color-mix(in hsl, var(--background) 78%, transparent) 6px, color-mix(in hsl, var(--background) 28%, transparent) 16px, transparent 24px)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-px hidden w-[24px] opacity-0 group-hover:opacity-100 in-data-[admin7-mobile=false]:lg:block in-data-[admin7-mobile=true]:min-[1440px]:block"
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
        className="hidden px-4 py-3 in-data-[admin7-mobile=true]:max-[1440px]:pe-0 sm:table-cell in-data-[admin7-mobile=true]:sm:max-[1440px]:shade-row-end in-data-[admin7-mobile=false]:sm:max-lg:shade-row-end in-data-[admin7-mobile=true]:lg:max-[1440px]:!w-[120px] in-data-[admin7-mobile=true]:lg:max-[1440px]:!min-w-0"
        style={columnStyles.status}
      >
        <MembersListItemStatus status={item.status} tiers={item.tiers} />
      </TableCell>
      {showEmailOpenRate && (
        <TableCell
          className="hidden px-4 py-3 in-data-[admin7-mobile=false]:lg:table-cell in-data-[admin7-mobile=true]:min-[1024px]:table-cell in-data-[admin7-mobile=true]:lg:max-[1440px]:!w-[100px] in-data-[admin7-mobile=true]:lg:max-[1440px]:!min-w-0"
          style={columnStyles.openRate}
        >
          <MembersListItemOpenRate emailOpenRate={item.email_open_rate} />
        </TableCell>
      )}
      <TableCell
        className="hidden px-4 py-3 in-data-[admin7-mobile=false]:lg:table-cell in-data-[admin7-mobile=true]:lg:max-[1440px]:!w-[140px] in-data-[admin7-mobile=true]:lg:max-[1440px]:!min-w-0 in-data-[admin7-mobile=true]:min-[1200px]:table-cell"
        style={columnStyles.location}
      >
        <MembersListItemLocation geolocation={item.geolocation} />
      </TableCell>
      <TableCell
        className="hidden px-4 py-3 in-data-[admin7-mobile=false]:lg:table-cell in-data-[admin7-mobile=true]:min-[1440px]:table-cell"
        style={columnStyles.created}
      >
        <MembersListItemCreated createdAt={item.created_at} />
      </TableCell>
      {activeColumns.map((col) => (
        <TableCell
          key={col.key}
          className="hidden px-4 py-3 in-data-[admin7-mobile=false]:lg:table-cell in-data-[admin7-mobile=true]:min-[1440px]:table-cell"
          style={columnStyles.dynamic}
        >
          <MembersListItemDynamicColumn column={col} member={item} timezone={timezone} />
        </TableCell>
      ))}
    </TableRow>
  );
});

export default MembersListItem;
export {
  MembersListItemName,
  MembersListItemStatus,
  MembersListItemOpenRate,
  MembersListItemLocation,
  MembersListItemCreated,
  MembersListItemDynamicColumn,
};
