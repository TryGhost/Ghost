import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tryghost/admin-x-framework';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { Checkbox, Field, FieldLabel, Input, Label, Link } from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { describeUnexpectedError, useAuthClient } from './client/auth-client';
import { AuthHeader, AuthLayout, FlowMessage, SubmitButton, type SubmitState } from './auth-layout';
import { finishSignIn } from './finish-sign-in';
import { clearPendingStep } from './pending-sign-in';
import { CodeInput, type CodeInputHandle } from '@/shared/two-step/code-input';

function formatWait(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** A pause that ticks once a second until it ends, then calls `onEnd`. */
function usePause(onEnd: () => void) {
  const [pause, setPause] = useState<{ until: number; now: number } | null>(null);
  const until = pause?.until ?? null;

  useEffect(() => {
    if (until === null) {
      return;
    }
    const interval = window.setInterval(() => {
      const now = Date.now();
      if (now >= until) {
        setPause(null);
        onEnd();
      } else {
        setPause({ until, now });
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [until, onEnd]);

  const start = useCallback((seconds: number) => {
    const now = Date.now();
    setPause({ until: now + seconds * 1000, now });
  }, []);

  return { paused: pause !== null, remaining: pause ? pause.until - pause.now : 0, start };
}

function TextAction({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <Link className="self-center text-sm" asChild>
      <button type="button" onClick={onClick}>
        {children}
      </button>
    </Link>
  );
}

/**
 * The authenticator-app step of a password sign-in. No email code is sent to
 * a user with an app; the app's code, or a single-use backup code, verifies
 * the session. Five wrong codes pause sign-in, for longer each time.
 */
export default function SigninAppCode() {
  const authClient = useAuthClient();
  const navigate = useNavigate();
  const { data: siteData } = useBrowseSite({ defaultErrorHandler: false });
  const siteTitle = siteData?.site.title || 'this site';

  const [useBackupCode, setUseBackupCode] = useState(false);
  const [code, setCode] = useState('');
  const [trustDevice, setTrustDevice] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [flowError, setFlowError] = useState('');
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const codeInput = useRef<CodeInputHandle>(null);
  const verifying = useRef(false);

  const endPause = useCallback(() => codeInput.current?.clear(), []);
  const { paused, remaining, start: startPause } = usePause(endPause);

  const fail = (message: string, setMessage: (message: string) => void) => {
    setMessage(message);
    setSubmitState('failed');
  };

  const verify = async (value: string) => {
    if (verifying.current || paused) {
      return;
    }
    setCodeError('');
    setFlowError('');

    const trimmed = value.trim();
    if (!trimmed) {
      return fail(
        useBackupCode ? 'Enter one of your backup codes' : 'Enter the 6-digit code from your app',
        setCodeError,
      );
    }
    if (!useBackupCode && !/^\d{6}$/.test(trimmed)) {
      return fail('Enter the 6-digit code from your app', setCodeError);
    }
    const step = useBackupCode
      ? authClient.twoFactor.verifyBackupCode
      : authClient.twoFactor.verifyTotp;
    if (!step) {
      // Only the Better Auth client has this step; the page was opened without it
      clearPendingStep();
      navigate('/signin', { replace: true, state: { expired: true } });
      return;
    }

    verifying.current = true;
    setSubmitState('running');
    try {
      const { error } = await step({ code: trimmed, trustDevice });
      if (!error) {
        finishSignIn();
      } else if (error.code === 'INVALID_CODE') {
        fail(
          useBackupCode
            ? 'That backup code didn’t work, or it has already been used.'
            : 'That code didn’t work. Codes change every 30 seconds, so try the newest one.',
          setCodeError,
        );
        if (!useBackupCode) {
          setCode('');
          codeInput.current?.clear();
        }
      } else if (error.code === 'TWO_FACTOR_EXPIRED') {
        clearPendingStep();
        navigate('/signin', { replace: true, state: { expired: true } });
      } else if (error.code === 'TWO_FACTOR_PAUSED') {
        setSubmitState('idle');
        setCode('');
        startPause(error.retryAfter ?? 30);
      } else {
        fail(error.message ?? '', setFlowError);
      }
    } catch (error) {
      fail(
        describeUnexpectedError(error, 'There was a problem verifying the code. Please try again.'),
        setFlowError,
      );
    } finally {
      verifying.current = false;
    }
  };

  const switchMode = () => {
    setUseBackupCode((current) => !current);
    setCode('');
    setCodeError('');
    setFlowError('');
    setSubmitState('idle');
  };

  const message = paused
    ? `Too many wrong codes. For your security, try again in ${formatWait(remaining)}.`
    : flowError || codeError;

  return (
    <AuthLayout>
      <form
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void verify(code);
        }}
      >
        <Stack gap="lg">
          {useBackupCode ? (
            <AuthHeader title="Enter a backup code">
              <p className="text-lg text-muted-foreground">
                Use one of the codes you saved when you set up your authenticator app.
              </p>
            </AuthHeader>
          ) : (
            <AuthHeader title="Enter your code">
              <p className="text-lg text-muted-foreground">
                Open your authenticator app and enter the 6-digit code for {siteTitle}.
              </p>
            </AuthHeader>
          )}
          {useBackupCode ? (
            <Field>
              <FieldLabel htmlFor="backup-code">Backup code</FieldLabel>
              <Input
                aria-invalid={Boolean(codeError) || undefined}
                autoComplete="off"
                className="font-mono"
                disabled={paused || submitState === 'running'}
                id="backup-code"
                placeholder="xxxx-xxxx"
                value={code}
                autoFocus
                data-1p-ignore
                onChange={(event) => {
                  setCode(event.target.value);
                  setCodeError('');
                  setSubmitState('idle');
                }}
              />
            </Field>
          ) : (
            <CodeInput
              ref={codeInput}
              disabled={paused || submitState === 'running'}
              invalid={Boolean(codeError)}
              label="Authenticator code"
              size="lg"
              autoFocus
              onChange={(value) => {
                setCode(value);
                setCodeError('');
                if (!verifying.current) {
                  setSubmitState('idle');
                }
              }}
              onComplete={(value) => void verify(value)}
            />
          )}
          <Inline className="self-center" gap="sm">
            <Checkbox
              checked={trustDevice}
              id="trust-device"
              onCheckedChange={(checked) => setTrustDevice(checked === true)}
            />
            <Label className="font-normal" htmlFor="trust-device">
              Trust this device
            </Label>
          </Inline>
          <SubmitButton
            disabled={paused}
            label="Verify →"
            showRetry={false}
            state={submitState}
            accent
          />
          <TextAction onClick={switchMode}>
            {useBackupCode ? 'Use your authenticator app instead' : 'Use a backup code'}
          </TextAction>
          {(paused || useBackupCode) && (
            <Text className="text-center" size="sm" tone="secondary">
              Lost your phone and your backup codes? Ask the site Owner or an Administrator to reset
              your two-step verification.
            </Text>
          )}
        </Stack>
      </form>
      <FlowMessage error={Boolean(message)}>{message}</FlowMessage>
    </AuthLayout>
  );
}
