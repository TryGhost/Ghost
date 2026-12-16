import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from '@tryghost/admin-x-framework';
import {
  Field,
  FieldLabel,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import { describeUnexpectedError, useAuthClient, useSiteAuth } from './client/auth-client';
import { AuthHeader, AuthLayout, FlowMessage, SubmitButton, type SubmitState } from './auth-layout';
import { finishSignIn } from './finish-sign-in';
import {
  type PendingStep,
  clearPendingStep,
  hasExpiredAppStep,
  readPendingStep,
  rememberPendingStep,
} from './pending-sign-in';
import { ResendCodeButton } from './resend-code-button';
import SigninAppCode from './signin-app-code';
import SigninSetupTwoStep from './signin-setup-two-step';

/**
 * The step after the password: the emailed code, an authenticator app's code,
 * or adding an app where the site requires one. A reload keeps the step.
 */
export default function SigninVerify() {
  const { state } = useLocation() as { state: PendingStep | null };
  const pending = state?.step ? state : readPendingStep();
  const { isPending } = useSiteAuth();
  const navigate = useNavigate();
  const [expired] = useState(() => !state?.step && hasExpiredAppStep());

  useEffect(() => {
    if (expired) {
      clearPendingStep();
      navigate('/signin', { replace: true, state: { expired: true } });
    }
  }, [expired, navigate]);

  // Each step needs the client `/site/` picks
  if (isPending || expired) {
    return null;
  }
  if (pending?.step === 'app') {
    return <SigninAppCode />;
  }
  if (pending?.step === 'setup') {
    return <SigninSetupTwoStep />;
  }
  return <SigninEmailCode twoFactorRequired={pending?.reason === 'required'} />;
}

function SigninEmailCode({ twoFactorRequired }: { twoFactorRequired: boolean }) {
  const authClient = useAuthClient();
  const navigate = useNavigate();

  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [flowError, setFlowError] = useState('');
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const verifying = useRef(false);
  // Counts the codes sent, so a check for a replaced code can't report on the new one.
  const codeEntry = useRef(0);

  const failWith = (message: string, setMessage: (message: string) => void) => {
    setMessage(message);
    setSubmitState('failed');
  };

  // A new code replaces whatever was typed, so the old code and its error go with it.
  const resetForNewCode = () => {
    codeEntry.current += 1;
    setCode('');
    setCodeError('');
    setFlowError('');
    if (!verifying.current) {
      setSubmitState('idle');
    }
  };

  const verify = async (value: string) => {
    if (verifying.current) {
      return;
    }
    setFlowError('');
    setCodeError('');

    const trimmed = value.trim();
    if (!trimmed) {
      return failWith('Verification code is required', setCodeError);
    }
    if (!/^\d{6}$/.test(trimmed)) {
      return failWith('Verification code must be 6 numbers', setCodeError);
    }

    verifying.current = true;
    setSubmitState('running');
    const entry = codeEntry.current;
    const replaced = () => entry !== codeEntry.current;
    try {
      const { data, error } = await authClient.twoFactor.verifyOtp({ code: trimmed });
      if (data?.twoFactorSetupRequired) {
        rememberPendingStep({ step: 'setup' });
        navigate('/signin/verify', { replace: true, state: { step: 'setup' } });
      } else if (!error) {
        finishSignIn();
      } else if (replaced()) {
        setSubmitState('idle');
      } else if (error.code === 'INVALID_CODE') {
        failWith('Your verification code is incorrect.', setCodeError);
      } else {
        failWith(error.message ?? '', setFlowError);
      }
    } catch (error) {
      if (replaced()) {
        setSubmitState('idle');
        return;
      }
      failWith(
        describeUnexpectedError(error, 'There was a problem verifying the code. Please try again.'),
        setFlowError,
      );
    } finally {
      verifying.current = false;
    }
  };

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
          <AuthHeader title={twoFactorRequired ? '2FA confirmation' : 'Verify it’s really you'}>
            <p className="text-lg text-muted-foreground">
              {twoFactorRequired ? (
                <>
                  Enter the <span className="whitespace-nowrap">sign-in</span> verification code
                  sent to your email.
                </>
              ) : (
                <>
                  It looks like you’re signing in from a new device. A{' '}
                  <span className="whitespace-nowrap">6-digit</span>{' '}
                  <span className="whitespace-nowrap">sign-in</span> verification code has been sent
                  to your email to keep your account safe.
                </>
              )}
            </p>
          </AuthHeader>
          <Field>
            <FieldLabel htmlFor="token">Verification code</FieldLabel>
            <InputGroup>
              <InputGroupInput
                aria-invalid={Boolean(codeError) || undefined}
                autoComplete="one-time-code"
                data-test-input="token"
                disabled={submitState === 'running'}
                id="token"
                inputMode="numeric"
                name="token"
                pattern="[0-9]*"
                placeholder="• • • • • •"
                type="text"
                value={code}
                data-1p-ignore
                onChange={(event) => {
                  const value = event.target.value;
                  setCode(value);
                  setCodeError('');
                  setFlowError('');
                  if (!verifying.current) {
                    setSubmitState('idle');
                  }
                  if (/^\d{6}$/.test(value.trim())) {
                    void verify(value);
                  }
                }}
              />
              <InputGroupAddon align="inline-end">
                <ResendCodeButton onError={setFlowError} onSent={resetForNewCode} />
              </InputGroupAddon>
            </InputGroup>
          </Field>
          <SubmitButton label="Verify →" state={submitState} accent />
        </Stack>
      </form>
      <FlowMessage error={Boolean(flowError || codeError)}>{flowError || codeError}</FlowMessage>
    </AuthLayout>
  );
}
