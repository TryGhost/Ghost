import { Table, TableHead, TableHeader, TableRow } from '@tryghost/shade/components';
import { cn } from '@tryghost/shade/utils';
import type { ActiveColumn } from '@/members/member-query-params';
import type { CSSProperties, Ref } from 'react';
import type { MemberTableColumnStyles } from './member-table-layout';

const PINNED_EDGE_FADE_STYLE = {
  left: '100%',
  background:
    'linear-gradient(to right, var(--members-sticky-fade-base) 0px, color-mix(in hsl, var(--members-sticky-fade-base) 78%, transparent) 6px, color-mix(in hsl, var(--members-sticky-fade-base) 28%, transparent) 16px, transparent 24px)',
} as CSSProperties;

export const MembersTableColGroup = ({
  activeColumns,
  columnStyles,
  showEmailOpenRate,
}: {
  activeColumns: ActiveColumn[];
  columnStyles: MemberTableColumnStyles;
  showEmailOpenRate: boolean;
}) => {
  return (
    <colgroup>
      <col
        className="max-sm:!w-full max-sm:!min-w-0 in-data-[admin7-mobile=true]:sm:max-[1440px]:!min-w-0 in-data-[admin7-mobile=false]:sm:max-lg:!w-auto in-data-[admin7-mobile=false]:sm:max-lg:!min-w-0 in-data-[admin7-mobile=true]:sm:max-lg:!w-auto in-data-[admin7-mobile=true]:lg:max-[1440px]:!w-auto in-data-[admin7-mobile=true]:lg:max-[1440px]:!min-w-0"
        style={columnStyles.member}
      />
      <col
        className="hidden sm:table-column in-data-[admin7-mobile=true]:lg:max-[1440px]:!w-[120px] in-data-[admin7-mobile=true]:lg:max-[1440px]:!min-w-0"
        style={columnStyles.status}
      />
      {showEmailOpenRate && (
        <col
          className="hidden in-data-[admin7-mobile=false]:lg:table-column in-data-[admin7-mobile=true]:min-[1024px]:table-column in-data-[admin7-mobile=true]:lg:max-[1440px]:!w-[100px] in-data-[admin7-mobile=true]:lg:max-[1440px]:!min-w-0"
          style={columnStyles.openRate}
        />
      )}
      <col
        className="hidden in-data-[admin7-mobile=false]:lg:table-column in-data-[admin7-mobile=true]:lg:max-[1440px]:!w-[140px] in-data-[admin7-mobile=true]:lg:max-[1440px]:!min-w-0 in-data-[admin7-mobile=true]:min-[1200px]:table-column"
        style={columnStyles.location}
      />
      <col
        className="hidden in-data-[admin7-mobile=false]:lg:table-column in-data-[admin7-mobile=true]:min-[1440px]:table-column"
        style={columnStyles.created}
      />
      {activeColumns.map((col) => (
        <col
          key={col.key}
          className="hidden in-data-[admin7-mobile=false]:lg:table-column in-data-[admin7-mobile=true]:min-[1440px]:table-column"
          style={columnStyles.dynamic}
        />
      ))}
    </colgroup>
  );
};

export const MembersTableHeader = ({
  activeColumns,
  className,
  columnStyles,
  headerRef,
  memberHeaderRef,
  showEmailOpenRate,
}: {
  activeColumns: ActiveColumn[];
  className?: string;
  columnStyles: MemberTableColumnStyles;
  headerRef?: Ref<HTMLTableSectionElement>;
  memberHeaderRef?: Ref<HTMLTableCellElement>;
  showEmailOpenRate: boolean;
}) => {
  return (
    <TableHeader
      ref={headerRef}
      className={cn(
        'hidden bg-transparent in-data-[admin7-mobile=false]:lg:table-header-group in-data-[admin7-mobile=true]:lg:table-header-group [&_th]:whitespace-nowrap',
        className,
      )}
    >
      <TableRow>
        <TableHead
          ref={memberHeaderRef}
          className="sticky left-0 z-[70] bg-transparent px-4 [--members-sticky-fade-base:var(--background)] in-data-[admin7-mobile=true]:lg:max-[1440px]:!w-auto in-data-[admin7-mobile=true]:lg:max-[1440px]:!min-w-0"
          style={columnStyles.member}
        >
          Member
        </TableHead>
        <TableHead
          className="bg-transparent px-4 in-data-[admin7-mobile=true]:lg:max-[1440px]:!w-[120px] in-data-[admin7-mobile=true]:lg:max-[1440px]:!min-w-0"
          style={columnStyles.status}
        >
          Status
        </TableHead>
        {showEmailOpenRate && (
          <TableHead
            className="bg-transparent px-4 in-data-[admin7-mobile=true]:max-[1024px]:hidden in-data-[admin7-mobile=true]:lg:max-[1440px]:!w-[100px] in-data-[admin7-mobile=true]:lg:max-[1440px]:!min-w-0"
            style={columnStyles.openRate}
          >
            Open rate
          </TableHead>
        )}
        <TableHead
          className="bg-transparent px-4 in-data-[admin7-mobile=true]:max-[1200px]:hidden in-data-[admin7-mobile=true]:lg:max-[1440px]:!w-[140px] in-data-[admin7-mobile=true]:lg:max-[1440px]:!min-w-0"
          style={columnStyles.location}
        >
          Location
        </TableHead>
        <TableHead
          className="bg-transparent px-4 in-data-[admin7-mobile=true]:max-[1440px]:hidden"
          style={columnStyles.created}
        >
          Created
        </TableHead>
        {activeColumns.map((col) => (
          <TableHead
            key={col.key}
            className="bg-transparent px-4 in-data-[admin7-mobile=true]:max-[1440px]:hidden"
            style={columnStyles.dynamic}
          >
            {col.label}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  );
};

export const PinnedMemberHeader = ({
  columnStyle,
  showPinnedEdge,
}: {
  columnStyle: CSSProperties;
  showPinnedEdge: boolean;
}) => {
  return (
    <div
      className="pointer-events-none absolute inset-y-0 left-0 z-[70] overflow-visible bg-transparent [--members-sticky-fade-base:var(--background)]"
      data-testid="members-pinned-header"
      style={columnStyle}
    >
      <Table className="w-full table-fixed border-collapse">
        <colgroup>
          <col style={{ width: '100%' }} />
        </colgroup>
        <TableHeader className="bg-transparent in-data-[admin7-mobile=false]:lg:table-header-group in-data-[admin7-mobile=true]:lg:table-header-group [&_th]:whitespace-nowrap">
          <TableRow>
            <TableHead className="bg-transparent px-4">Member</TableHead>
          </TableRow>
        </TableHeader>
      </Table>
      {showPinnedEdge && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-px w-[24px]"
          style={PINNED_EDGE_FADE_STYLE}
        />
      )}
    </div>
  );
};
