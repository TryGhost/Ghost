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
import { LucideIcon } from '@tryghost/shade/utils';
import { ListRowMenu, type ListRowAction } from '@/shared/list-row-menu';
import { useListRowMenuFocus } from '@/shared/use-list-row-menu-focus';
import AutomationStatusDialog from './automation-status-dialog';

type ListStatus = 'inactive' | 'archived';

type AutomationListActionsProps = {
  automation: AutomationBrowseItem;
  admin7Design: boolean;
  onDuplicate?: (id: string) => void;
  children: (button: ReactElement | null) => ReactElement;
};

const AutomationListActions = ({
  automation,
  admin7Design,
  onDuplicate,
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

  const label = `Actions for ${automation.name}`;
  const actions: ListRowAction[] = [];
  if (admin7Design) {
    actions.push({
      label: 'Duplicate',
      icon: <LucideIcon.Copy />,
      disabled: mutation.isPending || !onDuplicate,
      onSelect: () => onDuplicate?.(automation.id),
    });
  }
  if (automation.status === 'active') {
    actions.push({
      label: 'Turn off',
      icon: <LucideIcon.Power />,
      disabled: mutation.isPending,
      onSelect: () => confirmStatus('inactive'),
    });
  }
  if (automation.status === 'archived') {
    actions.push({
      label: 'Unarchive',
      icon: <LucideIcon.ArchiveRestore />,
      disabled: mutation.isPending,
      onSelect: () => changeStatus('inactive'),
    });
  } else {
    actions.push({
      label: 'Archive',
      icon: <LucideIcon.Archive />,
      disabled: mutation.isPending,
      onSelect: () =>
        admin7Design && automation.status === 'active'
          ? confirmStatus('archived')
          : changeStatus('archived'),
    });
  }

  return (
    <>
      {admin7Design ? (
        <ListRowMenu actions={actions} onAction={rememberTrigger}>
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
