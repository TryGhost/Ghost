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
import { leaveAuthNotice } from './auth-notice';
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
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const codeInput = useRef<CodeInputHandle>(null);
  const started = useRef(false);
  const verifying = useRef(false);

  const backToSignin = () => {
    clearPendingStep();
    navigate('/signin', { replace: true, state: { expired: true } });
  };

  const startSetup = authClient.twoFactor.setup;
  useEffect(() => {
    // Each call replaces the unconfirmed secret, so it runs once
    if (started.current || !startSetup) {
      return;
    }
    started.current = true;
    startSetup()
      .then(({ data, error: setupError }) => {
        if (data) {
          setSetup(data);
        } else {
          setError(setupError.message ?? 'There was a problem setting up two-step verification.');
        }
      })
      .catch((unexpected: unknown) =>
        setError(
          describeUnexpectedError(
            unexpected,
            'There was a problem setting up two-step verification.',
          ),
        ),
      );
  }, [startSetup]);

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
        setSubmitState('idle');
        setStep('codes');
      } else if (verifyError.code === 'INVALID_CODE') {
        setSubmitState('failed');
        setError('That code didn’t work. Try the newest code in your app.');
        codeInput.current?.clear();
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
              leaveAuthNotice('two-step-on');
              finishSignIn();
            }}
          />
        </Stack>
      </AuthLayout>
    );
  }

  if (!startSetup) {
    // Only the Better Auth client can add an app; sign in again to get it
    return (
      <AuthLayout>
        <Stack gap="lg">
          <AuthHeader title="Set up two-step verification" />
          <Button className="h-(--control-height) w-full" size="lg" onClick={backToSignin}>
            Back to sign in
          </Button>
        </Stack>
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
              <CopyFieldContent>
                <CopyFieldValue className="font-mono tracking-wider text-foreground">
                  {groupKey(setup.secret)}
                </CopyFieldValue>
                <CopyFieldActions>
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
