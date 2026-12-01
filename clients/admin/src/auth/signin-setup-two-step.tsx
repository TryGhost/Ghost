import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tryghost/admin-x-framework';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import {
  Button,
  CopyField,
  CopyFieldActions,
  CopyFieldContent,
  CopyFieldCopyButton,
  CopyFieldLabel,
  CopyFieldValue,
  LoadingIndicator,
} from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import { type TwoFactorSetup, describeUnexpectedError, useAuthClient } from './client/auth-client';
import { AuthHeader, AuthLayout, FlowMessage, SubmitButton, type SubmitState } from './auth-layout';
import {
  clearUnsavedCodesReminder,
  leaveAuthNotice,
  leaveUnsavedCodesReminder,
} from './auth-notice';
import { finishSignIn } from './finish-sign-in';
import { clearPendingStep } from './pending-sign-in';
import { BackupCodes } from '@/shared/two-step/backup-codes';
import { CodeInput, type CodeInputHandle } from '@/shared/two-step/code-input';
import { QrCode } from '@/shared/two-step/qr-code';

const groupKey = (secret: string) => secret.match(/.{1,4}/g)?.join(' ') ?? secret;

/**
 * The site requires two-step verification and this person has no app: after
 * the password (and any emailed code) they add one before they get in. The
 * session is held back until the app's first code confirms it.
 */
export default function SigninSetupTwoStep() {
  const authClient = useAuthClient();
  const navigate = useNavigate();
  const { data: siteData } = useBrowseSite({ defaultErrorHandler: false });
  const siteTitle = siteData?.site.title || 'This site';

  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [step, setStep] = useState<'scan' | 'codes'>('scan');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [startFailed, setStartFailed] = useState(false);
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const codeInput = useRef<CodeInputHandle>(null);
  const started = useRef(false);
  const verifying = useRef(false);

  const backToSignin = () => {
    clearPendingStep();
    navigate('/signin', { replace: true, state: { expired: true } });
  };
  // Added in another tab, which signed that session in; this one is still held
  const appAddedElsewhere = () => {
    clearPendingStep();
    navigate('/signin', { replace: true, state: { appAdded: true } });
  };

  const startSetup = authClient.twoFactor.setup;
  /** Resolves true once a new secret is showing */
  const start = async (): Promise<boolean> => {
    if (!startSetup) {
      return false;
    }
    setError('');
    setStartFailed(false);
    try {
      const { data, error: setupError } = await startSetup();
      if (data) {
        setSetup(data);
        return true;
      } else if (setupError.code === 'TOTP_ALREADY_ENABLED') {
        appAddedElsewhere();
      } else if (setupError.status === 401) {
        // The held session ran out
        backToSignin();
      } else {
        setError(setupError.message ?? 'There was a problem setting up two-step verification.');
        setStartFailed(true);
      }
    } catch (unexpected) {
      setError(
        describeUnexpectedError(
          unexpected,
          'There was a problem setting up two-step verification.',
        ),
      );
      setStartFailed(true);
    }
    return false;
  };
  const startOnce = useRef(start);
  useEffect(() => {
    // Each call replaces the unconfirmed secret, so it runs once
    if (started.current) {
      return;
    }
    started.current = true;
    void startOnce.current();
  }, []);

  const verify = async (value: string) => {
    const verifySetup = authClient.twoFactor.verifySetup;
    if (verifying.current || value.length !== 6 || !verifySetup) {
      return;
    }
    verifying.current = true;
    setError('');
    setSubmitState('running');
    try {
      const { error: verifyError } = await verifySetup({ code: value });
      if (!verifyError) {
        // This session is now signed in, so a reload lands in Admin without these codes
        leaveUnsavedCodesReminder();
        setSubmitState('idle');
        setStep('codes');
      } else if (verifyError.code === 'INVALID_CODE') {
        setSubmitState('failed');
        setError('That code didn’t work. Try the newest code in your app.');
        codeInput.current?.clear();
      } else if (verifyError.code === 'TOTP_ALREADY_ENABLED') {
        appAddedElsewhere();
      } else if (verifyError.code === 'TWO_FACTOR_SETUP_REPLACED') {
        // Started again in another tab, so this QR code is stale; show the new one
        setSubmitState('idle');
        codeInput.current?.clear();
        if (await start()) {
          setError('Setup was started again somewhere else. Scan the new code to continue.');
        }
      } else if (verifyError.status === 401) {
        // The held session ran out
        backToSignin();
      } else {
        setSubmitState('failed');
        setError(verifyError.message ?? '');
        codeInput.current?.clear();
      }
    } catch (unexpected) {
      setSubmitState('failed');
      setError(
        describeUnexpectedError(
          unexpected,
          'There was a problem verifying the code. Please try again.',
        ),
      );
    } finally {
      verifying.current = false;
    }
  };

  if (step === 'codes' && setup) {
    return (
      <AuthLayout>
        <Stack gap="lg">
          <AuthHeader title="Save your backup codes" />
          <BackupCodes
            codes={setup.backupCodes}
            finishLabel="Continue to Ghost"
            siteTitle={siteData?.site.title ?? 'Ghost'}
            onFinish={() => {
              clearUnsavedCodesReminder();
              leaveAuthNotice('two-step-on');
              finishSignIn();
            }}
          />
        </Stack>
      </AuthLayout>
    );
  }

  if (!startSetup || startFailed) {
    // Only the Better Auth client can add an app; sign in again to get it
    return (
      <AuthLayout>
        <Stack gap="lg">
          <AuthHeader title="Set up two-step verification" />
          {startFailed && (
            <Button className="h-(--control-height) w-full" size="lg" onClick={() => void start()}>
              Try again
            </Button>
          )}
          <Button
            className="h-(--control-height) w-full"
            size="lg"
            variant={startFailed ? 'outline' : 'default'}
            onClick={backToSignin}
          >
            Back to sign in
          </Button>
        </Stack>
        <FlowMessage error>{error}</FlowMessage>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void verify(code);
        }}
      >
        <Stack gap="lg">
          <AuthHeader title="Set up two-step verification">
            <p className="text-lg text-muted-foreground">
              {siteTitle} requires it for all staff. Scan this code with an authenticator app like
              1Password or Authy, then enter the 6-digit code it shows.
            </p>
          </AuthHeader>
          <Stack align="center" gap="md">
            {/* Dark on light in either theme, so every scanner reads it */}
            <div className="flex size-42 items-center justify-center rounded-lg border border-border-default bg-white p-3 text-black">
              {setup ? (
                <QrCode
                  className="size-36"
                  label="QR code for your authenticator app"
                  value={setup.totpURI}
                />
              ) : (
                <LoadingIndicator size="md" />
              )}
            </div>
          </Stack>
          {setup && (
            <CopyField value={setup.secret}>
              <CopyFieldLabel>Can’t scan? Enter this key instead:</CopyFieldLabel>
              <CopyFieldContent className="h-auto py-2">
                <CopyFieldValue className="flex-1 font-mono tracking-wider break-words whitespace-normal! text-foreground">
                  {groupKey(setup.secret)}
                </CopyFieldValue>
                {/* Beside the key and always shown, so it never covers part of it */}
                <CopyFieldActions className="static shrink-0 translate-y-0 md:pointer-events-auto md:opacity-100">
                  <CopyFieldCopyButton />
                </CopyFieldActions>
              </CopyFieldContent>
            </CopyField>
          )}
          <CodeInput
            ref={codeInput}
            disabled={!setup || submitState === 'running'}
            invalid={Boolean(error)}
            label="Authenticator code"
            size="lg"
            onChange={(value) => {
              setCode(value);
              setError('');
              if (!verifying.current) {
                setSubmitState('idle');
              }
            }}
            onComplete={(value) => void verify(value)}
          />
          <SubmitButton
            disabled={!setup}
            label="Verify →"
            showRetry={false}
            state={submitState}
            accent
          />
        </Stack>
      </form>
      <FlowMessage error={Boolean(error)}>{error}</FlowMessage>
    </AuthLayout>
  );
}
