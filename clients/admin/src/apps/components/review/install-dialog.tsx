import React from 'react';
import { toast } from 'sonner';
import { useNavigate } from '@tryghost/admin-x-framework';
import type { AppInstallationPreview } from '@tryghost/admin-x-framework/api/app-installations';
import { AlreadyInstalled } from './already-installed';
import { Failed } from './failed';
import { Loading } from './loading';
import { Review } from './review';
import { ReviewDialog } from './review-dialog';
import { useReview } from './use-review';
import { installFailureOf } from '@/apps/lib/install-failure';
import { appRoute } from '@/apps/lib/routes';

/**
 * The install link's screen. Ghost fetches and checks the app's manifest, the publisher reviews
 * it, and confirming installs the app, or moves the site's installation to this link, exactly as
 * reviewed. An app the site already has from this link isn't reviewed here: its page is.
 */
export const InstallDialog: React.FC<{ manifestUrl: string | null }> = ({ manifestUrl }) => {
  const navigate = useNavigate();
  const { preview, reload, notice, confirmFailure, confirmReviewed, isConfirming } =
    useReview(manifestUrl);

  const close = () => navigate('/apps', { replace: true });
  const open = (installationId: string) => navigate(appRoute(installationId), { replace: true });

  const confirmAndLeave = (reviewed: AppInstallationPreview) =>
    void confirmReviewed(reviewed, (installed) => {
      const { name } = reviewed.manifest;
      toast.success(reviewed.installation ? `Changes to ${name} approved` : `${name} installed`);
      if (installed) {
        open(installed.id);
      } else {
        close();
      }
    });

  let content: React.ReactNode;
  const reviewed = preview.data;
  const current = reviewed?.installation;
  if (!manifestUrl) {
    content = <Failed attempted="check" failure={{ kind: 'incomplete-link' }} onClose={close} />;
  } else if (preview.isFetching || !reviewed) {
    content = preview.error ? (
      <Failed
        attempted="check"
        failure={installFailureOf(preview.error)}
        onClose={close}
        onRetry={() => void reload()}
      />
    ) : (
      <Loading />
    );
  } else if (confirmFailure) {
    content = (
      <Failed
        attempted={current ? 'approve' : 'install'}
        failure={confirmFailure}
        onClose={close}
        onRetry={() => confirmAndLeave(reviewed)}
      />
    );
  } else if (!current || current.manifest_url !== reviewed.manifest_url) {
    content = (
      <Review
        // An install that turns out to be a move starts afresh, as another screen would.
        key={current ? 'approve' : 'install'}
        isConfirming={isConfirming}
        notice={notice}
        preview={reviewed}
        onClose={close}
        onConfirm={() => confirmAndLeave(reviewed)}
      />
    );
  } else {
    content = (
      <AlreadyInstalled installation={current} onClose={close} onOpen={() => open(current.id)} />
    );
  }

  return (
    <ReviewDialog locked={isConfirming} onClose={close}>
      {content}
    </ReviewDialog>
  );
};
