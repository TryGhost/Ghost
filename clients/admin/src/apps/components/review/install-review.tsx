import React, { useState } from 'react';
import { toast } from 'sonner';
import { isOutdatedReviewCode } from '@tryghost/app-contracts';
import { useIsCurrentLocation, useNavigate } from '@tryghost/admin-x-framework';
import type { AppInstallationPreview } from '@tryghost/admin-x-framework/api/app-installations';
import { AlreadyInstalled } from './already-installed';
import { Failed } from './failed';
import { Loading } from './loading';
import { Review } from './review';
import { REVIEW_CHANGED } from './review-header';
import { type InstallFailure, apiErrorOf, installFailureOf } from '@/apps/lib/install-failure';
import { appRoute } from '@/apps/lib/routes';
import { useAppReturn } from '@/apps/lib/use-app-return';
import { useInstallFlow } from '@/apps/lib/use-install-flow';
import { ConsentScreen } from '@/shared/consent-screen';

/** Ghost puts the review it fetched instead in a 409's `details`, which is typed `unknown`. */
function isPreview(value: unknown): value is AppInstallationPreview {
  const preview = value as Partial<AppInstallationPreview> | null;
  return (
    typeof preview?.manifest_url === 'string' &&
    typeof preview.digest === 'string' &&
    Array.isArray(preview.manifest?.surfaces) &&
    preview.installation !== undefined
  );
}

/**
 * The install link's screen. Ghost fetches and checks the app's manifest, the publisher reviews
 * it, and confirming installs the app, or moves the site's installation to this link, exactly as
 * reviewed. An app the site already has from this link isn't reviewed here: its page is.
 */
export const InstallReview: React.FC<{ manifestUrl: string | null }> = ({ manifestUrl }) => {
  const navigate = useNavigate();
  const isCurrentReview = useIsCurrentLocation();
  const { preview, reload, replace, confirm, isConfirming } = useInstallFlow(manifestUrl);
  const [notice, setNotice] = useState<string>();
  // Kept while shown, so Try again confirms the same review.
  const [confirmFailure, setConfirmFailure] = useState<InstallFailure>();

  const { fromApp, close } = useAppReturn();
  const open = (installationId: string) =>
    navigate(appRoute(installationId), { replace: true, state: { fromApp } });

  const confirmReviewed = async (reviewed: AppInstallationPreview) => {
    setConfirmFailure(undefined);
    try {
      const installed = await confirm(reviewed);
      // Another install link has the same pathname but owns a different review.
      if (!isCurrentReview()) {
        return;
      }
      const { name } = reviewed.manifest;
      toast.success(reviewed.installation ? `Changes to ${name} approved` : `${name} installed`);
      if (installed) {
        open(installed.id);
      } else {
        close();
      }
    } catch (error) {
      if (!isCurrentReview()) {
        return;
      }
      const apiError = apiErrorOf(error);
      const code = apiError?.code;
      if (isOutdatedReviewCode(code)) {
        // Only a changed manifest or installation can carry the current review; otherwise
        // fetch it.
        setNotice(REVIEW_CHANGED);
        const details: unknown = apiError?.details;
        const sendsReview = code === 'APP_MANIFEST_CHANGED' || code === 'APP_INSTALLATION_CHANGED';
        if (sendsReview && isPreview(details)) {
          replace(details);
        } else {
          await reload();
        }
      } else {
        setConfirmFailure(installFailureOf(error));
      }
    }
  };

  let content: React.ReactNode;
  const reviewed = preview.data;
  const current = reviewed?.installation;
  if (!manifestUrl) {
    content = <Failed attempted="check" failure={{ kind: 'incomplete-link' }} onClose={close} />;
  } else if (preview.isFetching || preview.error || !reviewed) {
    content = preview.error ? (
      <Failed
        attempted="check"
        failure={installFailureOf(preview.error)}
        onClose={close}
        onRetry={() => void reload()}
      />
    ) : (
      <Loading onCancel={close} />
    );
  } else if (confirmFailure) {
    content = (
      <Failed
        attempted={current ? 'approve' : 'install'}
        failure={confirmFailure}
        onClose={close}
        onRetry={() => void confirmReviewed(reviewed)}
      />
    );
  } else if (!current || current.manifest_url !== reviewed.manifest_url) {
    content = (
      <Review
        isConfirming={isConfirming}
        notice={notice}
        preview={reviewed}
        onClose={close}
        onConfirm={() => void confirmReviewed(reviewed)}
      />
    );
  } else {
    content = (
      <AlreadyInstalled installation={current} onClose={close} onOpen={() => open(current.id)} />
    );
  }

  // Start at the top again if Ghost replaces the manifest or the approved installation.
  // The new warning and permissions can otherwise be offscreen on a short display.
  return (
    <ConsentScreen
      key={JSON.stringify([
        reviewed?.digest,
        current?.revision,
        preview.isFetching,
        Boolean(confirmFailure || preview.error),
      ])}
      testId="app-install-dialog"
      onCancel={isConfirming ? undefined : close}
    >
      {content}
    </ConsentScreen>
  );
};
