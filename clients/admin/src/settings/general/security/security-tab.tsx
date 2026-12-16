import { type ReactNode, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Banner,
  Button,
  LoadingIndicator,
} from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { getSettingValue } from '@tryghost/admin-x-framework/api/settings';
import { type User } from '@tryghost/admin-x-framework/api/users';
import {
  type TwoFactorSetupResponseType,
  readTwoFactorError,
  useDisableTwoFactor,
  useRegenerateBackupCodes,
  useResetUserTwoFactor,
  useSetUpTwoFactor,
  useTwoFactorStatus,
} from '@tryghost/admin-x-framework/api/two-factor';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';
import { cn } from '@tryghost/shade/utils';
import { toast } from 'sonner';
import { useGlobalData } from '@/settings/providers/global-data-context';
import { AuthenticatorSetupDialog } from './authenticator-setup-dialog';
import { BackupCodes } from '@/shared/two-step/backup-codes';
import { CodeConfirmDialog } from './code-confirm-dialog';
import { codeErrorMessage } from './two-factor-messages';
import { canResetTwoFactor } from './use-staff-two-factor';

const BACKUP_CODE_COUNT = 10;

/** The grey box that holds a person's two-step state */
function TwoStepBox({
  badges,
  description,
  children,
}: {
  badges: ReactNode;
  description: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Stack align="start" className="rounded-lg bg-muted p-4" data-testid="two-step-box" gap="md">
      <Stack gap="xs">
        <Inline gap="sm">
          <Text as="h3" size="md" weight="semibold">
            Two-step verification
          </Text>
          {badges}
        </Inline>
        {/* 13px: Shade's text-base step, which the Text size scale skips */}
        <Text className="text-base" tone="secondary">
          {description}
        </Text>
      </Stack>
      {children}
    </Stack>
  );
}

function NewCodesDialog({
  codes,
  siteTitle,
  onFinish,
}: {
  codes: string[] | null;
  siteTitle: string;
  onFinish: () => void;
}) {
  return (
    // No way to close it but Done, so the codes can't vanish before they're saved
    <AlertDialog open={Boolean(codes)}>
      <AlertDialogContent
        onEscapeKeyDown={(event) => {
          event.stopPropagation();
          event.preventDefault();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Your new backup codes</AlertDialogTitle>
        </AlertDialogHeader>
        {codes && (
          <BackupCodes codes={codes} finishLabel="Done" siteTitle={siteTitle} onFinish={onFinish} />
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function OwnSecurity({ user, siteTitle }: { user: User; siteTitle: string }) {
  const { config, settings } = useGlobalData();
  const { data: status, isLoading, refetch } = useTwoFactorStatus();
  const { mutateAsync: setUp, isPending: settingUp } = useSetUpTwoFactor();
  const { mutateAsync: regenerate } = useRegenerateBackupCodes();
  const { mutateAsync: disable } = useDisableTwoFactor();
  const [setup, setSetup] = useState<TwoFactorSetupResponseType | null>(null);
  const [newCodes, setNewCodes] = useState<string[] | null>(null);
  const [dialog, setDialog] = useState<'none' | 'regenerate' | 'turn-off'>('none');

  if (isLoading) {
    return <LoadingIndicator size="md" />;
  }
  if (!status) {
    return (
      <Text size="md" tone="secondary">
        Couldn’t load your two-step verification settings. Please try again.
      </Text>
    );
  }

  const startSetup = async () => {
    try {
      setSetup(await setUp(null));
    } catch (e) {
      toast.error(codeErrorMessage(e));
      if (readTwoFactorError(e).code === 'TOTP_ALREADY_ENABLED') {
        void refetch();
      }
    }
  };

  const codesLeft = status.backupCodesRemaining ?? 0;
  const emailCode =
    getSettingValue<boolean>(settings, 'require_email_mfa') === true
      ? ', and Ghost emails you a code every time you sign in'
      : config.security?.staffDeviceVerification
        ? ', and Ghost emails you a code when you sign in on a new device'
        : '';

  return (
    <>
      {status.enabled ? (
        <TwoStepBox
          badges={
            <>
              <Badge variant="success">On</Badge>
              {status.required && <Badge variant="warning">Required</Badge>}
            </>
          }
          description={
            <>
              You sign in with a code from your authenticator app.{' '}
              <span
                className={cn(codesLeft <= 3 && 'font-medium text-state-warning')}
                data-testid="backup-codes-left"
              >
                {codesLeft} of {BACKUP_CODE_COUNT} backup codes left.
              </span>
              {status.required &&
                ' This site requires two-step verification, so it can’t be turned off.'}
            </>
          }
        >
          <Inline gap="sm">
            <Button
              className="bg-surface-elevated"
              variant="outline"
              onClick={() => setDialog('regenerate')}
            >
              Get new codes
            </Button>
            {!status.required && (
              <Button variant="destructive-ghost" onClick={() => setDialog('turn-off')}>
                Turn off
              </Button>
            )}
          </Inline>
        </TwoStepBox>
      ) : (
        <TwoStepBox
          badges={
            <>
              <Badge variant="outline">Off</Badge>
              {status.required && <Badge variant="warning">Required</Badge>}
            </>
          }
          description={
            <>
              Each time you sign in, enter a code from an authenticator app like 1Password or Authy,
              so a stolen password isn’t enough to get in.
              {status.required &&
                ' This site requires it, so you’ll be asked to set it up next time you sign in.'}
            </>
          }
        >
          <Button
            className="bg-surface-elevated"
            disabled={settingUp}
            variant="outline"
            onClick={() => void startSetup()}
          >
            {settingUp ? <LoadingIndicator size="sm" /> : 'Turn on'}
          </Button>
        </TwoStepBox>
      )}
      <AuthenticatorSetupDialog
        setup={setup}
        siteTitle={siteTitle}
        onCancel={() => setSetup(null)}
        onFinish={() => {
          setSetup(null);
          toast.success('Two-step verification is on', {
            description: `Next time you sign in, use a code from your app. We’ve emailed ${user.email} to let you know.`,
          });
        }}
      />
      <CodeConfirmDialog
        confirmLabel="Get new codes"
        description="Your old backup codes stop working as soon as you get new ones."
        open={dialog === 'regenerate'}
        title="Get new backup codes?"
        onCancel={() => setDialog('none')}
        onSubmitCode={async (code) => {
          const { backupCodes } = await regenerate({ code });
          setDialog('none');
          setNewCodes(backupCodes);
        }}
      />
      <NewCodesDialog
        codes={newCodes}
        siteTitle={siteTitle}
        onFinish={() => {
          setNewCodes(null);
          toast.success('New backup codes saved', {
            description: `Your old codes no longer work. We’ve emailed ${user.email} to let you know.`,
          });
        }}
      />
      <CodeConfirmDialog
        confirmLabel="Turn off"
        description={`You’ll sign in with your password${emailCode}. Your backup codes stop working, and you’ll be signed out everywhere else.`}
        open={dialog === 'turn-off'}
        title="Turn off two-step verification?"
        destructive
        onCancel={() => setDialog('none')}
        onSubmitCode={async (code) => {
          await disable({ code });
          setDialog('none');
          toast.success('Two-step verification is off', {
            description: `We’ve emailed ${user.email} to let you know.`,
          });
        }}
      />
    </>
  );
}

/** An Owner or Administrator resets someone else's authenticator app. */
function ResetTwoFactorCard({ user }: { user: User }) {
  const [confirming, setConfirming] = useState(false);
  const { mutateAsync: resetTwoFactor, isPending } = useResetUserTwoFactor();
  const handleError = useHandleError();
  const firstName = user.name?.split(' ')[0] || user.email;

  if (user.two_factor_enabled === false) {
    return (
      <TwoStepBox
        badges={<Badge variant="outline">Off</Badge>}
        description={`${firstName} hasn’t turned on two-step verification, so there’s nothing to reset.`}
      />
    );
  }

  const reset = async () => {
    try {
      await resetTwoFactor(user.id);
      setConfirming(false);
      toast.success('Two-step verification reset', {
        description: `We emailed ${firstName} to let them know.`,
      });
    } catch (e) {
      handleError(e);
    }
  };

  return (
    <TwoStepBox
      badges={user.two_factor_enabled && <Badge variant="success">On</Badge>}
      description={`If ${firstName} lost their phone and their backup codes, reset their two-step verification. Their app and backup codes stop working, then they can set up a new app. We’ll email ${firstName} to let them know.`}
    >
      <Button
        className="bg-surface-elevated text-destructive"
        variant="outline"
        onClick={() => setConfirming(true)}
      >
        Reset two-step verification
      </Button>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent onEscapeKeyDown={(event) => event.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset {firstName}’s two-step verification?</AlertDialogTitle>
            <AlertDialogDescription>
              Their authenticator app and backup codes stop working, and they’re signed out
              everywhere. Next time they sign in, Ghost won’t ask for a code from their app.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Banner variant="info">
            <Text size="md">Only do this if you’re sure it’s really {firstName} asking.</Text>
          </Banner>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isPending}
              variant="destructive"
              onClick={(event) => {
                event.preventDefault();
                void reset();
              }}
            >
              {isPending ? 'Resetting…' : 'Reset'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </TwoStepBox>
  );
}

/** The Security tab of a staff profile: your own two-step, or the reset for someone else's. */
export function SecurityTab({ user }: { user: User }) {
  const { currentUser, siteData } = useGlobalData();
  const siteTitle = siteData?.title || 'your site';

  if (user.id === currentUser.id) {
    return <OwnSecurity siteTitle={siteTitle} user={currentUser} />;
  }
  if (canResetTwoFactor(currentUser, user)) {
    return <ResetTwoFactorCard user={user} />;
  }
  return null;
}
