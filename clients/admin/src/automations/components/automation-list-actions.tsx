import { useRef, useState, type ReactElement } from 'react';
import { toast } from 'sonner';
import {
  useSetAutomationStatus,
  type AutomationBrowseItem,
} from '@tryghost/admin-x-framework/api/automations';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tryghost/shade/components';
import type { TableRowSelection } from '@/shared/use-table-selection';
import { ListBatchDialog } from '@/shared/list-batch-dialog';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';
import { ListRowMenu, type ListRowAction } from '@/shared/list-row-menu';
import { useListRowMenuFocus } from '@/shared/use-list-row-menu-focus';
import AutomationStatusDialog from './automation-status-dialog';

type ListStatus = 'inactive' | 'archived';

export type AutomationBatch = {
  rows: AutomationBrowseItem[];
  action: 'Archive' | 'Turn off' | 'Unarchive';
};

export function AutomationBatchDialog({
  batch,
  onClose,
  onComplete,
  onCloseAutoFocus,
}: {
  batch: AutomationBatch;
  onClose: () => void;
  onComplete: (failed: Set<string>) => void;
  onCloseAutoFocus: () => void;
}) {
  const { rows, action } = batch;
  const mutation = useSetAutomationStatus();
  const live = rows.filter((row) => row.status === 'active');
  const runs = live.reduce((count, row) => count + (row.stats?.in_progress_run_count ?? 0), 0);
  const description =
    action === 'Unarchive'
      ? 'These automations will return to the list switched off.'
      : !live.length
        ? 'You can unarchive these automations later.'
        : runs && live.every((row) => row.stats)
          ? `Live automations will stop. Members will be removed from ${formatNumber(runs)} ${runs === 1 ? 'run' : 'runs'} in progress.`
          : 'Live automations will stop and any members currently in progress will be removed.';
  return (
    <ListBatchDialog
      confirm={action}
      description={description}
      rows={rows}
      run={({ id }) =>
        mutation.mutateAsync({ id, status: action === 'Archive' ? 'archived' : 'inactive' })
      }
      success={
        action === 'Archive'
          ? 'Automations archived'
          : action === 'Unarchive'
            ? 'Automations unarchived'
            : 'Automations turned off'
      }
      title={`${action} ${formatNumber(rows.length)} automations?`}
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      onComplete={onComplete}
    />
  );
}

type AutomationListActionsProps = {
  automation: AutomationBrowseItem;
  admin7Design: boolean;
  selection: TableRowSelection;
  targets: AutomationBrowseItem[];
  onBatch: (batch: AutomationBatch) => void;
  onBatchTrigger: (element: HTMLElement) => void;
  onDuplicate?: () => void;
  children: (button: ReactElement | null) => ReactElement;
};

const AutomationListActions = ({
  automation,
  admin7Design,
  onDuplicate,
  targets,
  selection,
  onBatch,
  onBatchTrigger,
  children,
}: AutomationListActionsProps) => {
  const mutation = useSetAutomationStatus();
  const legacyTrigger = useRef<HTMLButtonElement>(null);
  const { rememberTrigger, restoreFocus } = useListRowMenuFocus();
  const [pendingStatus, setPendingStatus] = useState<ListStatus | null>(null);

  const changeStatus = (status: ListStatus) => {
    if (mutation.isPending) {
      return;
    }
    mutation.mutate(
      { id: automation.id, status },
      {
        onSuccess: () => setPendingStatus(null),
        onError: () => toast.error('Automation couldn’t be saved'),
      },
    );
  };

  const confirmStatus = (status: ListStatus) => {
    mutation.reset();
    setPendingStatus(status);
  };

  const multiple = targets.length > 1;
  const label = `Actions for ${automation.name}`;
  const actions: ListRowAction[] = [];
  if (admin7Design) {
    actions.push({
      label: 'Duplicate',
      icon: <LucideIcon.Copy />,
      disabled: mutation.isPending || !onDuplicate,
      onSelect: () => onDuplicate?.(),
    });
  }
  if (targets.every((row) => row.status === 'active')) {
    actions.push({
      label: 'Turn off',
      icon: <LucideIcon.Power />,
      disabled: mutation.isPending,
      onSelect: () =>
        multiple ? onBatch({ action: 'Turn off', rows: targets }) : confirmStatus('inactive'),
    });
  }
  if (targets.every((row) => row.status === 'archived')) {
    actions.push({
      label: 'Unarchive',
      icon: <LucideIcon.ArchiveRestore />,
      disabled: mutation.isPending,
      onSelect: () =>
        multiple ? onBatch({ action: 'Unarchive', rows: targets }) : changeStatus('inactive'),
    });
  } else if (targets.every((row) => row.status !== 'archived')) {
    actions.push({
      label: 'Archive',
      icon: <LucideIcon.Archive />,
      disabled: mutation.isPending,
      onSelect: () =>
        multiple
          ? onBatch({ action: 'Archive', rows: targets })
          : admin7Design && automation.status === 'active'
            ? confirmStatus('archived')
            : changeStatus('archived'),
    });
  }

  return (
    <>
      {admin7Design ? (
        <ListRowMenu
          actions={actions}
          selection={selection}
          onAction={multiple ? onBatchTrigger : rememberTrigger}
        >
          {children(null)}
        </ListRowMenu>
      ) : (
        children(
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={legacyTrigger}
                aria-label={label}
                className="text-muted-foreground group-hover:bg-background group-hover:shadow-control-outline hover:bg-background hover:text-foreground"
                disabled={mutation.isPending}
                size="icon"
                variant="ghost"
                data-row-secondary
              >
                <LucideIcon.MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {actions.map((action) => (
                <DropdownMenuItem
                  key={action.label}
                  disabled={action.disabled}
                  onSelect={action.onSelect}
                >
                  {action.icon}
                  {action.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>,
        )
      )}
      <AutomationStatusDialog
        inProgressRuns={admin7Design ? automation.stats?.in_progress_run_count : undefined}
        isError={mutation.isError}
        isPending={mutation.isPending}
        open={pendingStatus !== null}
        status={pendingStatus ?? 'inactive'}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (admin7Design) {
            restoreFocus();
          } else {
            legacyTrigger.current?.focus();
          }
        }}
        onConfirm={() => pendingStatus && changeStatus(pendingStatus)}
        onOpenChange={(open) => {
          if (!open) {
            setPendingStatus(null);
          }
        }}
      />
    </>
  );
};

export default AutomationListActions;
