import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tryghost/admin-x-framework';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { useTwoFactorStatus } from '@tryghost/admin-x-framework/api/two-factor';
import { toast } from 'sonner';

// Carries a confirmation across the reload that follows a session change.
const AUTH_NOTICE_KEY = 'ghost-admin:auth-notice';
// Set by a sign-in, so the signed-in admin checks the backup codes left once.
const BACKUP_CODES_CHECK_KEY = 'ghost-admin:check-backup-codes';
const LOW_BACKUP_CODES = 3;
// Set once setup during sign-in is confirmed, cleared once its backup codes are saved.
const UNSAVED_CODES_KEY = 'ghost-admin:unsaved-backup-codes';

const NOTICES = {
  'password-updated': 'Password updated',
  'two-step-on': 'Two-step verification is on',
} as const;

type AuthNotice = keyof typeof NOTICES;

const isAuthNotice = (value: string | null): value is AuthNotice =>
  value !== null && Object.hasOwn(NOTICES, value);

export function leaveAuthNotice(notice: AuthNotice): void {
  try {
    window.sessionStorage.setItem(AUTH_NOTICE_KEY, notice);
  } catch {
    // Storage can be unavailable; the confirmation is then skipped.
  }
}

export function leaveBackupCodesCheck(): void {
  try {
    window.sessionStorage.setItem(BACKUP_CODES_CHECK_KEY, '1');
  } catch {
    // Storage can be unavailable; the check is then skipped.
  }
}

function hasBackupCodesCheck(): boolean {
  try {
    return window.sessionStorage.getItem(BACKUP_CODES_CHECK_KEY) !== null;
  } catch {
    return false;
  }
}

function clearBackupCodesCheck(): void {
  try {
    window.sessionStorage.removeItem(BACKUP_CODES_CHECK_KEY);
  } catch {
    // Nothing to clear.
  }
}

export function leaveUnsavedCodesReminder(): void {
  try {
    window.sessionStorage.setItem(UNSAVED_CODES_KEY, '1');
  } catch {
    // Storage can be unavailable; the reminder is then skipped.
  }
}

export function clearUnsavedCodesReminder(): void {
  try {
    window.sessionStorage.removeItem(UNSAVED_CODES_KEY);
  } catch {
    // Nothing to clear.
  }
}

function takeUnsavedCodesReminder(): boolean {
  try {
    const left = window.sessionStorage.getItem(UNSAVED_CODES_KEY) !== null;
    window.sessionStorage.removeItem(UNSAVED_CODES_KEY);
    return left;
  } catch {
    return false;
  }
}

/** A reload after confirming setup skips the backup codes; point to new ones. */
function useUnsavedCodesReminder(enabled: boolean): void {
  const navigate = useNavigate();
  const { data: currentUser } = useCurrentUser();
  const done = useRef(false);

  useEffect(() => {
    if (!enabled || !currentUser || done.current) {
      return;
    }
    done.current = true;
    if (!takeUnsavedCodesReminder()) {
      return;
    }
    const { slug } = currentUser;
    toast.warning('Your backup codes weren’t saved', {
      id: 'unsaved-backup-codes',
      description: 'Get new ones in your profile, under Security, so you don’t get locked out.',
      duration: Infinity,
      action: {
        label: 'Get new codes',
        onClick: () => navigate(`/settings/staff/${slug}/security`),
      },
    });
  }, [enabled, currentUser, navigate]);
}

/** After a sign-in, warns a user with an app who is running out of backup codes. */
function useLowBackupCodesWarning(enabled: boolean): void {
  const navigate = useNavigate();
  const [check] = useState(hasBackupCodesCheck);
  const done = useRef(false);
  const { data: site } = useBrowseSite({ enabled: enabled && check, defaultErrorHandler: false });
  const totp = site?.site.auth?.methods?.totp === true;
  const { data: currentUser } = useCurrentUser();
  const { data: status, isError } = useTwoFactorStatus({
    enabled: enabled && check && totp,
    defaultErrorHandler: false,
    retry: false,
  });

  useEffect(() => {
    if (!enabled || !check || done.current || !site || !currentUser) {
      return;
    }
    if (totp && !status && !isError) {
      return;
    }
    done.current = true;
    clearBackupCodesCheck();

    const remaining = status?.enabled ? status.backupCodesRemaining : null;
    if (remaining === null || remaining === undefined || remaining > LOW_BACKUP_CODES) {
      return;
    }
    const { slug } = currentUser;
    toast.warning(`You have ${remaining} backup ${remaining === 1 ? 'code' : 'codes'} left`, {
      id: 'low-backup-codes',
      description: 'Get new ones in your profile, under Security, so you don’t get locked out.',
      action: {
        label: 'Get new codes',
        onClick: () => navigate(`/settings/staff/${slug}/security`),
      },
    });
  }, [enabled, check, site, currentUser, totp, status, isError, navigate]);
}

/** Shows a confirmation left before the last reload, once. */
export function useAuthNotice(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) {
      return;
    }
    try {
      const notice = window.sessionStorage.getItem(AUTH_NOTICE_KEY);
      window.sessionStorage.removeItem(AUTH_NOTICE_KEY);
      if (isAuthNotice(notice)) {
        toast.info(NOTICES[notice]);
      }
    } catch {
      // Nothing was left behind.
    }
  }, [enabled]);

  useLowBackupCodesWarning(enabled);
  useUnsavedCodesReminder(enabled);
}
