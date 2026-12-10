import { useState } from 'react';
import { isOutdatedReviewCode } from '@tryghost/app-contracts';
import type {
  AppInstallation,
  AppInstallationPreview,
} from '@tryghost/admin-x-framework/api/app-installations';
import { REVIEW_CHANGED } from './review-header';
import { type InstallFailure, apiErrorOf, installFailureOf } from '@/apps/lib/install-failure';
import { useInstallFlow } from '@/apps/lib/use-install-flow';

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
 * Reviewing an app at `manifestUrl`, as the install link's dialog and the marketplace's approval
 * page both do. Confirming installs it, or moves the site's installation to it, exactly as
 * reviewed. If Ghost finds the app or the installation changed since, the review is replaced with
 * the current one and says so, and nothing is installed.
 */
export function useReview(manifestUrl: string | null) {
  const { preview, reload, replace, confirm, isConfirming } = useInstallFlow(manifestUrl);
  const [notice, setNotice] = useState<string>();
  // Kept while shown, so Try again confirms the same review.
  const [confirmFailure, setConfirmFailure] = useState<InstallFailure>();

  /**
   * Confirms `reviewed`, then calls `onConfirmed` with the new installation on a fresh install, or
   * nothing when it approved the site's installation.
   */
  const confirmReviewed = async (
    reviewed: AppInstallationPreview,
    onConfirmed: (installed: AppInstallation | undefined) => void,
  ) => {
    setConfirmFailure(undefined);
    try {
      onConfirmed(await confirm(reviewed));
    } catch (error) {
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

  return { preview, reload, notice, confirmFailure, confirmReviewed, isConfirming };
}
