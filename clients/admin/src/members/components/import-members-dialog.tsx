import { useCallback } from 'react';
import { useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { buildMembersUrl } from '@/members/member-route';
import { buildQuotedListFilter } from '@/shared/filter-sources';
import { ImportMembersModal } from './bulk-action-modals';
import { type ImportResponse } from './bulk-action-modals/import-members/state';

interface ImportMembersDialogProps {
  onImportComplete?: (importResponse?: ImportResponse) => void;
}

export function ImportMembersDialog({ onImportComplete }: ImportMembersDialogProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const currentSearch = location.search ?? '';

  const handleClose = useCallback(
    (importResponse?: ImportResponse) => {
      if (importResponse?.importLabel) {
        navigate(
          buildMembersUrl({
            filter: buildQuotedListFilter('label', [importResponse.importLabel.slug]),
          }),
          { replace: true },
        );
        return;
      }

      navigate(`/members${currentSearch}`, { replace: true });
    },
    [currentSearch, navigate],
  );
  const handleComplete = useCallback(
    (importResponse?: ImportResponse) => onImportComplete?.(importResponse),
    [onImportComplete],
  );
  const handleOpenChange = useCallback(() => {}, []);

  return (
    <ImportMembersModal
      open={location.pathname === '/members/import'}
      onClose={handleClose}
      onComplete={handleComplete}
      onOpenChange={handleOpenChange}
    />
  );
}
