import { useState } from 'react';
import { escapeNqlString } from '@tryghost/nql-string';
import {
  type Member,
  useDisableMemberCommenting,
  useEnableMemberCommenting,
  useMemberLogout,
} from '@tryghost/admin-x-framework/api/members';
import { Switch } from '@tryghost/shade/components';
import { formatNumber } from '@tryghost/shade/utils';
import { ListBatchDialog } from '@/shared/list-batch-dialog';
import { BulkDialogs, type BulkDialog } from './members-menu';

type MemberBatchAction = BulkDialog | 'logout' | 'enableCommenting' | 'disableCommenting';
export type MemberBatch = { action: MemberBatchAction; members: Member[] };

export function MemberBatchDialog({
  batch,
  onClose,
  onComplete,
}: {
  batch: MemberBatch;
  onClose: () => void;
  onComplete: (failed: Set<string>) => void;
}) {
  const { action, members } = batch;
  const logout = useMemberLogout();
  const disable = useDisableMemberCommenting();
  const enable = useEnableMemberCommenting();
  const [hideComments, setHideComments] = useState(false);
  const count = formatNumber(members.length);

  if (action === 'logout') {
    return (
      <ListBatchDialog
        confirm="Sign out"
        description="These members will need to sign in again on each device."
        rows={members}
        run={({ id }) => logout.mutateAsync({ id })}
        success="Members signed out"
        title={`Sign out ${count} members from all devices?`}
        onClose={onClose}
        onComplete={onComplete}
      />
    );
  }

  if (action === 'enableCommenting' || action === 'disableCommenting') {
    const blocking = action === 'disableCommenting';
    return (
      <ListBatchDialog
        confirm={blocking ? 'Disable commenting' : 'Enable commenting'}
        description={
          blocking
            ? 'These members will no longer be able to comment. You can re-enable commenting anytime.'
            : 'These members will be able to comment again.'
        }
        rows={members}
        run={({ id }) =>
          blocking
            ? disable.mutateAsync({ id, reason: 'Disabled from member settings', hideComments })
            : enable.mutateAsync({ id })
        }
        success={blocking ? 'Commenting disabled' : 'Commenting enabled'}
        title={`${blocking ? 'Disable' : 'Enable'} commenting for ${count} members?`}
        onClose={onClose}
        onComplete={onComplete}
      >
        {blocking && (
          <label className="flex items-center justify-between gap-4">
            Hide all previous comments
            <Switch checked={hideComments} onCheckedChange={setHideComments} />
          </label>
        )}
      </ListBatchDialog>
    );
  }

  // The same explicit IDs scope the backup, label lookup and write, even if the
  // search or saved segment changes while the confirmation is open.
  return (
    <BulkDialogs
      memberCount={members.length}
      nql={`id:[${members.map((member) => escapeNqlString(member.id)).join(',')}]`}
      open={action}
      onComplete={onComplete}
      onOpenChange={(next) => !next && onClose()}
    />
  );
}
