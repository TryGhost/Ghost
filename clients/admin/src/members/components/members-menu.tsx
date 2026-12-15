import { PageHeader } from '@tryghost/shade/patterns';
import React, { createContext, useCallback, useContext, useState } from 'react';
import {
  AddLabelModal,
  DeleteModal,
  RemoveLabelModal,
  UnsubscribeModal,
} from './bulk-action-modals';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tryghost/shade/components';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';
import { buildMemberOperationParams } from '@/members/member-query-params';
import { toast } from 'sonner';
import { useBrowseNewsletters } from '@tryghost/admin-x-framework/api/newsletters';
import {
  type BulkEditAction,
  type BulkOperationResponseType,
  useBulkDeleteMembers,
  useBulkEditMembers,
} from '@tryghost/admin-x-framework/api/members';
import { useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { useMembersScreen } from '@/members/members-screen-context';
import { canBulkDeleteMembers } from '@/members/members-view-state';
import { exportMembers } from './members-actions-helpers';

export type BulkDialog = 'addLabel' | 'removeLabel' | 'unsubscribe' | 'delete';

const BulkDialogContext = createContext<(dialog: BulkDialog) => void>(() => {});

function useExport(nql?: string, search?: string) {
  return useCallback(async () => {
    try {
      await exportMembers(nql, search);
    } catch (e) {
      toast.error('Export failed', {
        description:
          'Try again in a moment. If an export is already running, wait for it to finish first.',
      });
      throw e;
    }
  }, [nql, search]);
}

// The edit endpoint wraps its result in `bulk`. Some Admin clients return
// the unwrapped result, as the delete endpoint does.
function checkBulkEdit(result: BulkOperationResponseType | { bulk: BulkOperationResponseType }) {
  const { meta } = 'bulk' in result ? result.bulk : result;
  if (meta.stats.unsuccessful) {
    // Failed records can be label or newsletter relations, not member IDs.
    // Keep the original selection available for retry.
    throw new Error('Some members could not be updated');
  }
}

export function BulkDialogs({
  memberCount,
  nql,
  search = '',
  onComplete,
  open,
  onOpenChange,
}: {
  memberCount: number;
  nql?: string;
  search?: string;
  onComplete?: (failed: Set<string>) => void;
  open: BulkDialog | null;
  onOpenChange: (dialog: BulkDialog | null) => void;
}) {
  const close = (failed = new Set<string>()) => {
    onComplete?.(failed);
    onOpenChange(null);
  };
  const setOpen = (dialog: BulkDialog) => (next: boolean) => onOpenChange(next ? dialog : null);
  const handleExport = useExport(nql, search);

  const { data: newslettersData } = useBrowseNewsletters({
    searchParams: { filter: 'status:-archived', limit: '50' },
  });
  const activeNewsletters = newslettersData?.newsletters || [];

  const { mutateAsync: bulkEditAsync, isPending: isBulkEditing } = useBulkEditMembers();
  const { mutate: bulkDelete, isPending: isBulkDeleting } = useBulkDeleteMembers();
  const [isUnsubscribing, setIsUnsubscribing] = useState(false);
  const memberOperationParams = buildMemberOperationParams({ nql, search });

  const edit = async (action: BulkEditAction) => {
    checkBulkEdit(await bulkEditAsync({ ...memberOperationParams, action }));
  };

  const handleAddLabel = async (labelIds: string[]) => {
    try {
      for (const labelId of labelIds) {
        await edit({ type: 'addLabel', meta: { label: { id: labelId } } });
      }
      close();
      toast.success(labelIds.length > 1 ? 'Labels added successfully' : 'Label added successfully');
    } catch {
      toast.error('Failed to add label', {
        description: 'There was a problem applying this label. Please try again.',
      });
    }
  };

  const handleRemoveLabel = async (labelIds: string[]) => {
    try {
      for (const labelId of labelIds) {
        await edit({ type: 'removeLabel', meta: { label: { id: labelId } } });
      }
      close();
      toast.success(
        labelIds.length > 1 ? 'Labels removed successfully' : 'Label removed successfully',
      );
    } catch {
      toast.error('Failed to remove label', {
        description: 'There was a problem removing this label. Please try again.',
      });
    }
  };

  const handleUnsubscribe = async (newsletterIds: string[] | null) => {
    if (newsletterIds === null) {
      try {
        await edit({ type: 'unsubscribe' });
        close();
        toast.success('Members unsubscribed successfully');
      } catch {
        toast.error('Failed to unsubscribe members', {
          description: 'There was a problem unsubscribing these members. Please try again.',
        });
      }
      return;
    }

    setIsUnsubscribing(true);
    try {
      const results = await Promise.allSettled(
        newsletterIds.map((id) => edit({ type: 'unsubscribe', newsletter: id })),
      );
      const succeeded = results.filter((r) => r.status === 'fulfilled').length;
      const total = results.length;

      if (succeeded === total) {
        close();
        toast.success(`Unsubscribed from ${total} ${total === 1 ? 'newsletter' : 'newsletters'}`);
      } else if (succeeded > 0) {
        toast.warning(`Unsubscribed from ${succeeded} of ${total} newsletters`, {
          description: 'Some newsletters could not be unsubscribed. Please try again.',
        });
      } else {
        toast.error('Failed to unsubscribe members', {
          description: 'There was a problem unsubscribing these members. Please try again.',
        });
      }
    } catch {
      toast.error('Failed to unsubscribe members', {
        description: 'There was a problem unsubscribing these members. Please try again.',
      });
    } finally {
      setIsUnsubscribing(false);
    }
  };

  const handleDelete = () => {
    bulkDelete(memberOperationParams, {
      onSuccess: ({ meta }) => {
        if (meta.stats.unsuccessful) {
          if (meta.unsuccessfulIds?.length) {
            close(new Set(meta.unsuccessfulIds));
          }
          toast.error('Some members could not be deleted', {
            description: 'Check the remaining members before trying again.',
          });
          return;
        }
        close();
        toast.success('Members deleted successfully');
      },
      onError: () => {
        toast.error('Failed to delete members', {
          description: 'There was a problem deleting these members. Please try again.',
        });
      },
    });
  };

  return (
    <>
      <AddLabelModal
        memberCount={memberCount}
        open={open === 'addLabel'}
        onConfirm={handleAddLabel}
        onOpenChange={setOpen('addLabel')}
      />
      <RemoveLabelModal
        isLoading={isBulkEditing}
        memberCount={memberCount}
        nql={nql}
        open={open === 'removeLabel'}
        search={search}
        onConfirm={(labelIds) => void handleRemoveLabel(labelIds)}
        onOpenChange={setOpen('removeLabel')}
      />
      <UnsubscribeModal
        isLoading={isBulkEditing || isUnsubscribing}
        memberCount={memberCount}
        newsletters={activeNewsletters}
        open={open === 'unsubscribe'}
        onConfirm={(newsletterIds) => void handleUnsubscribe(newsletterIds)}
        onOpenChange={setOpen('unsubscribe')}
      />
      <DeleteModal
        isLoading={isBulkDeleting}
        memberCount={memberCount}
        open={open === 'delete'}
        onConfirm={handleDelete}
        onExportBackup={handleExport}
        onOpenChange={setOpen('delete')}
      />
    </>
  );
}

export function MembersMenu({ children }: { children: React.ReactNode }) {
  const { filters, list } = useMembersScreen();
  const [openDialog, setOpenDialog] = useState<BulkDialog | null>(null);

  return (
    <BulkDialogContext.Provider value={setOpenDialog}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <PageHeader.Action data-testid="members-actions" label="Member actions" iconOnly>
            <LucideIcon.MoreHorizontal className="size-4" />
          </PageHeader.Action>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">{children}</DropdownMenuContent>
      </DropdownMenu>
      <BulkDialogs
        memberCount={list.total}
        nql={filters.listFilter}
        open={openDialog}
        search={filters.search}
        onOpenChange={setOpenDialog}
      />
    </BulkDialogContext.Provider>
  );
}

export function ImportMembersItem() {
  const navigate = useNavigate();
  const location = useLocation();

  return (
    <DropdownMenuItem onClick={() => navigate(`/members/import${location.search ?? ''}`)}>
      <LucideIcon.Upload className="mr-2 size-4" />
      Import members
    </DropdownMenuItem>
  );
}

export function ExportMembersItem() {
  const { filters, list } = useMembersScreen();
  const handleExport = useExport(filters.listFilter, filters.search);

  if (list.total === 0) {
    return null;
  }

  return (
    <DropdownMenuItem onClick={() => void handleExport()}>
      <LucideIcon.Download className="mr-2 size-4" />
      {filters.hasFilterOrSearch
        ? `Export ${formatNumber(list.total)} members`
        : 'Export all members'}
    </DropdownMenuItem>
  );
}

const membersNoun = (count: number) =>
  `${formatNumber(count)} ${count === 1 ? 'member' : 'members'}`;

export function BulkMemberItems() {
  const openDialog = useContext(BulkDialogContext);
  const { filters, list } = useMembersScreen();
  const { isLoading: isLoadingNewsletters } = useBrowseNewsletters({
    searchParams: { filter: 'status:-archived', limit: '50' },
  });

  if (list.total === 0) {
    return null;
  }

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => openDialog('addLabel')}>
        <LucideIcon.Tags className="mr-2 size-4" />
        Add label to {membersNoun(list.total)}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => openDialog('removeLabel')}>
        <LucideIcon.Tag className="mr-2 size-4" />
        Remove label from {membersNoun(list.total)}
      </DropdownMenuItem>
      <DropdownMenuItem disabled={isLoadingNewsletters} onClick={() => openDialog('unsubscribe')}>
        <LucideIcon.MailX className="mr-2 size-4" />
        Unsubscribe {membersNoun(list.total)}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        className="text-destructive focus:text-destructive"
        disabled={!canBulkDeleteMembers(filters.filters, filters.listFilter)}
        onClick={() => openDialog('delete')}
      >
        <LucideIcon.Trash2 className="mr-2 size-4" />
        Delete {membersNoun(list.total)}
      </DropdownMenuItem>
    </>
  );
}
