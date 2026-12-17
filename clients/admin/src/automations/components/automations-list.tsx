import AutomationStatusBadge from './automation-status-badge';
import { useTableSelection } from '@/shared/use-table-selection';
import { useListRowMenuFocus } from '@/shared/use-list-row-menu-focus';
import AutomationListActions, {
  AutomationBatchDialog,
  type AutomationBatch,
} from './automation-list-actions';
import React from 'react';
import { useListNow } from '@/shared/list-clock-context';
import { formatListDate } from '@/shared/list-date';
import type { AutomationBrowseItem } from '@tryghost/admin-x-framework/api/automations';
import { Link } from '@tryghost/admin-x-framework';
import {
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  RowPrimaryAction,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import { cn, formatNumber, formatTimestamp } from '@tryghost/shade/utils';

// Widths are scoped to `lg` because below that the stats lay out on the row's
// grid rather than in table cells, where a fixed width would fight the columns.
const inlineColumn = 'lg:w-27 lg:max-xl:px-1.5 xl:w-32 2xl:w-36';
const AUTOMATION_STAT_COLUMNS = [
  {
    key: 'lastEntry',
    mobileSpan: 'max-lg:col-span-5',
    label: 'Last started',
    widthClassName: 'lg:w-40',
    skeletonWidthClassName: 'w-20',
  },
  {
    key: 'totalEntries',
    mobileSpan: 'max-lg:col-span-3',
    label: 'Total runs',
    widthClassName: 'lg:w-32',
    skeletonWidthClassName: 'w-10',
  },
  {
    key: 'inProgressEntries',
    mobileSpan: 'max-lg:col-span-4',
    label: 'In progress',
    widthClassName: 'lg:w-32',
    skeletonWidthClassName: 'w-10',
  },
] as const;

export type AutomationsToShow = 'non-archived' | 'archived' | 'all';

const EMPTY_COPY = {
  'non-archived': {
    title: 'No active automations',
    description: 'Every automation you have is archived. Switch views to see them.',
  },
  archived: {
    title: 'Nothing archived',
    description: 'Archiving an automation takes it off your list without deleting it.',
  },
  all: {
    title: 'No automations yet',
    description: 'Automations you create will show up here.',
  },
};

interface AutomationsListProps {
  admin7Design?: boolean;
  timezone?: string;
  automations: AutomationBrowseItem[];
  automationsToShow: AutomationsToShow;
  isLoading?: boolean;
  canManage: boolean;
  availableSlots?: number;
  onDuplicate?: (rows: AutomationBrowseItem[]) => Promise<Set<string>>;
}

function LastStarted({ date, timezone }: { date: string; timezone?: string }) {
  const now = useListNow();
  const label = timezone ? formatListDate(date, { timezone, now }) : formatTimestamp(date);
  return <time dateTime={date}>{label || 'Unknown'}</time>;
}

function InlineAutomationName({ automation }: { automation: AutomationBrowseItem }) {
  const [open, setOpen] = React.useState(false);
  const description = automation.description.trim();
  const label = (
    <span className="relative z-10 inline-flex max-w-full items-baseline gap-2.5 align-middle">
      <span
        className={cn(
          'max-w-full shrink-0 truncate text-md font-[550] @max-[180px]:line-clamp-2 @max-[180px]:leading-snug @max-[180px]:wrap-anywhere @max-[180px]:whitespace-normal',
          description && '@[300px]:max-w-[65%]',
        )}
      >
        {automation.name}
      </span>
      {description && (
        <span className="truncate text-muted-foreground @max-[300px]:hidden">{description}</span>
      )}
    </span>
  );

  return (
    <div className="@container">
      <RowPrimaryAction asChild>
        <Link
          aria-description={description || undefined}
          aria-label={automation.name}
          className="rounded-sm focus-visible:outline-hidden"
          to={`/automations/${automation.id}`}
          onBlur={() => setOpen(false)}
          onFocus={(event) => setOpen(event.currentTarget.matches(':focus-visible'))}
        >
          {/* The link stretches over the row. Only the text should trigger a hover preview. */}
          {description ? (
            <Tooltip delayDuration={600} open={open} disableHoverableContent onOpenChange={setOpen}>
              <TooltipTrigger asChild>{label}</TooltipTrigger>
              <TooltipContent
                align="start"
                className="max-w-80 text-sm leading-normal wrap-anywhere whitespace-pre-wrap"
                sideOffset={8}
              >
                {description}
              </TooltipContent>
            </Tooltip>
          ) : (
            label
          )}
        </Link>
      </RowPrimaryAction>
    </div>
  );
}

const AutomationsListSkeleton: React.FC<{ inline: boolean }> = ({ inline }) => {
  return (
    <Table
      aria-busy="true"
      aria-label="Automations"
      className={cn('flex flex-col lg:table', inline ? 'lg:table-fixed' : 'table-auto')}
      data-testid="automations-list-loading"
    >
      <TableBody className="flex flex-col lg:table-row-group">
        {Array.from({ length: 2 }, (_, index) => (
          <TableRow
            key={index}
            aria-hidden="true"
            className={cn(
              'grid w-full grid-cols-[repeat(3,minmax(0,1fr))_auto] items-center gap-x-4 gap-y-3 py-6 max-lg:shade-row-stacked lg:table-row lg:gap-0 lg:p-0',
              inline && 'lg:h-(--list-table-row-height)',
            )}
          >
            <TableCell className="col-span-3 row-start-1 min-w-0 p-0 lg:table-cell lg:p-4">
              <Skeleton className="h-3 w-48 max-w-full" />
              {!inline && <Skeleton className="mt-1 h-3 w-80 max-w-full" />}
            </TableCell>
            {AUTOMATION_STAT_COLUMNS.map((column) => (
              <TableCell
                key={column.key}
                className={cn(
                  'row-start-2 min-w-0 p-0 lg:table-cell lg:p-4',
                  inline ? inlineColumn : column.widthClassName,
                )}
              >
                <Skeleton className={cn('h-3', column.skeletonWidthClassName)} />
              </TableCell>
            ))}
            <TableCell
              className={cn(
                'col-start-4 row-start-1 w-auto p-0 text-right lg:table-cell lg:p-4 lg:text-left',
                inline ? inlineColumn : 'lg:w-28',
              )}
            >
              <Skeleton className="ml-auto h-3 w-16 lg:ml-0" />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
};

const AutomationsList: React.FC<AutomationsListProps> = ({
  admin7Design = false,
  timezone = 'Etc/UTC',
  automations,
  automationsToShow,
  isLoading = false,
  canManage,
  onDuplicate,
  availableSlots = 0,
}) => {
  const filteredAutomations = automations.filter((automation) => {
    if (automationsToShow === 'all') {
      return true;
    }
    return automationsToShow === 'archived'
      ? automation.status === 'archived'
      : automation.status !== 'archived';
  });

  const [batch, setBatch] = React.useState<AutomationBatch | null>(null);
  const { rememberTrigger, restoreFocus } = useListRowMenuFocus();
  const selection = useTableSelection(filteredAutomations, {
    enabled: admin7Design && canManage && !isLoading,
    scope: automationsToShow,
    suspended: !!batch,
  });

  if (isLoading) {
    return <AutomationsListSkeleton inline={admin7Design} />;
  }

  if (filteredAutomations.length === 0 && !batch) {
    const { title, description } = EMPTY_COPY[automations.length === 0 ? 'all' : automationsToShow];

    return (
      <Stack align="center" className="py-16 text-center" gap="xs">
        <Text as="h3" weight="medium">
          {title}
        </Text>
        <Text className="max-w-80 text-pretty" leading="tight" size="sm" tone="secondary">
          {description}
        </Text>
      </Stack>
    );
  }

  const showRunAnalytics = filteredAutomations.every(
    (automation) => automation.stats !== undefined,
  );

  const table = (
    <Table
      aria-label="Automations"
      className={cn(
        'flex flex-col lg:table',
        admin7Design && showRunAnalytics ? 'lg:table-fixed' : 'table-auto',
        !showRunAnalytics && 'border-t',
      )}
      data-testid="automations-list"
    >
      {showRunAnalytics && (
        <TableHeader className="hidden lg:table-header-group">
          <TableRow className="hover:bg-transparent">
            <TableHead className="lg:px-4" scope="col">
              Automation
            </TableHead>
            {AUTOMATION_STAT_COLUMNS.map((column) => (
              <TableHead
                key={column.key}
                className={cn('lg:px-4', admin7Design ? inlineColumn : column.widthClassName)}
                scope="col"
              >
                {column.label}
              </TableHead>
            ))}
            <TableHead className={cn('lg:px-4', admin7Design ? inlineColumn : 'w-28')} scope="col">
              Status
            </TableHead>
            {canManage && !admin7Design && (
              <TableHead className="w-16" scope="col">
                <span className="sr-only">Actions</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
      )}
      <TableBody className="flex flex-col lg:table-row-group">
        {filteredAutomations.map((automation) => {
          const description = automation.description.trim();
          const lastEntry = automation.stats?.last_run_created_at;
          const totalEntries = automation.stats?.total_run_count ?? 0;
          const inProgressEntries = automation.stats?.in_progress_run_count ?? 0;
          const statCells = {
            lastEntry: {
              content: lastEntry ? (
                <LastStarted date={lastEntry} timezone={admin7Design ? timezone : undefined} />
              ) : (
                'Never'
              ),
              isEmpty: !lastEntry,
            },
            totalEntries: {
              content: formatNumber(totalEntries),
              isEmpty: totalEntries === 0,
            },
            inProgressEntries: {
              content: formatNumber(inProgressEntries),
              isEmpty: inProgressEntries === 0,
            },
          };

          const renderRow = (actions: React.ReactElement | null) => (
            <TableRow
              key={automation.id}
              className={cn(
                'grid w-full cursor-pointer items-center gap-x-4 gap-y-3 py-6 hover:bg-table-row-hover max-lg:shade-row-stacked lg:table-row lg:gap-0 lg:p-0',
                actions
                  ? 'grid-cols-[repeat(3,minmax(0,1fr))_auto_auto]'
                  : 'grid-cols-[repeat(3,minmax(0,1fr))_auto]',
                admin7Design &&
                  'max-lg:grid-cols-12 max-lg:gap-x-0 max-lg:py-4 lg:h-(--list-table-row-height) lg:[&>*]:py-2',
              )}
              data-testid="automation-list-row"
            >
              <TableHead
                className={cn(
                  'static col-span-3 row-start-1 h-auto min-w-0 p-0 text-left text-base font-normal tracking-normal text-foreground lg:table-cell lg:max-w-0 lg:p-4',
                  admin7Design && 'max-lg:col-span-9',
                )}
                scope="row"
              >
                {admin7Design ? (
                  <InlineAutomationName automation={automation} />
                ) : (
                  <>
                    <RowPrimaryAction asChild>
                      <Link
                        className="rounded-sm focus-visible:outline-hidden"
                        to={`/automations/${automation.id}`}
                      >
                        <span className="block text-md font-semibold">{automation.name}</span>
                      </Link>
                    </RowPrimaryAction>
                    {description && (
                      <span className="block truncate text-muted-foreground">{description}</span>
                    )}
                  </>
                )}
              </TableHead>
              {showRunAnalytics &&
                AUTOMATION_STAT_COLUMNS.map((column) => {
                  const cell = statCells[column.key];

                  return (
                    <TableCell
                      key={column.key}
                      className={cn(
                        'row-start-2 flex min-w-0 flex-col p-0 lg:table-cell lg:p-4',
                        admin7Design
                          ? ['tabular-nums', inlineColumn, column.mobileSpan]
                          : column.widthClassName,
                        cell.isEmpty && 'text-muted-foreground',
                      )}
                    >
                      {cell.content}
                      {/* The column headers are hidden below `lg`, so each stat
                          carries its own label there. */}
                      <span className="mt-0.5 text-sm leading-tight whitespace-nowrap text-muted-foreground lg:hidden">
                        {column.label}
                      </span>
                    </TableCell>
                  );
                })}
              <TableCell
                className={cn(
                  'col-start-4 row-start-1 w-auto p-0 text-right lg:table-cell lg:p-4',
                  showRunAnalytics ? 'lg:w-28 lg:text-left' : 'lg:w-32',
                  admin7Design && 'max-lg:col-span-3',
                  admin7Design && showRunAnalytics && inlineColumn,
                  admin7Design && 'max-lg:col-start-10',
                )}
              >
                <AutomationStatusBadge plain={admin7Design} status={automation.status} />
              </TableCell>
              {actions && (
                <TableCell className="col-start-5 row-start-1 w-auto p-0 text-right lg:table-cell lg:w-16 lg:p-4">
                  {actions}
                </TableCell>
              )}
            </TableRow>
          );

          const row = selection.forRow(automation.id);
          const targets = row.selected ? selection.selected : [automation];
          return canManage ? (
            <AutomationListActions
              key={automation.id}
              admin7Design={admin7Design}
              automation={automation}
              selection={row}
              targets={targets}
              onBatch={setBatch}
              onBatchTrigger={rememberTrigger}
              onDuplicate={
                onDuplicate && targets.length <= availableSlots
                  ? () => void onDuplicate(targets).then(selection.finishBackgroundAction)
                  : undefined
              }
            >
              {renderRow}
            </AutomationListActions>
          ) : (
            renderRow(null)
          );
        })}
      </TableBody>
    </Table>
  );

  return (
    <>
      {table}
      {batch && (
        <AutomationBatchDialog
          batch={batch}
          onClose={() => setBatch(null)}
          onCloseAutoFocus={restoreFocus}
          onComplete={selection.keepOnly}
        />
      )}
    </>
  );
};

export default AutomationsList;
