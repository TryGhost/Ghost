import { type FormEvent, useState } from 'react';
import { useNavigate } from '@tryghost/admin-x-framework';
import { Button, Checkbox, Field, FieldLabel, Input } from '@tryghost/shade/components';
import { Inline, Stack } from '@tryghost/shade/primitives';
import { describeUnexpectedError, useAuthClient } from './client/auth-client';
import { AuthHeader, AuthLayout, FlowMessage, SubmitButton, type SubmitState } from './auth-layout';
import { reloadAdmin } from './reload';
import { takeSigninRedirect } from './signin-redirect';

/**
 * The authenticator-app step of a password sign-in (Better Auth client). No
 * email code is sent to a user with an app: the server skips it, and the
 * app's code verifies the new session. A backup code stands in for a lost
 * phone. Trusting the device skips both steps there until the trust expires.
 */
export default function SigninVerifyTotp() {
  const authClient = useAuthClient();
  const navigate = useNavigate();

  const [useBackupCode, setUseBackupCode] = useState(false);
  const [code, setCode] = useState('');
  const [trustDevice, setTrustDevice] = useState(false);
  const [codeError, setCodeError] = useState('');
  const [flowError, setFlowError] = useState('');
  const [submitState, setSubmitState] = useState<SubmitState>('idle');

  const fail = (message: string, setMessage: (message: string) => void) => {
    setMessage(message);
    setSubmitState('failed');
  };

  const verify = async (event: FormEvent) => {
    event.preventDefault();
    setCodeError('');
    setFlowError('');

    const trimmed = code.trim();
    if (!trimmed) {
      return fail(
        useBackupCode ? 'Backup code is required' : 'Authentication code is required',
        setCodeError,
      );
    }
    if (!useBackupCode && !/^\d{6}$/.test(trimmed)) {
      return fail('Authentication code must be 6 numbers', setCodeError);
    }
    const step = useBackupCode
      ? authClient.twoFactor.verifyBackupCode
      : authClient.twoFactor.verifyTotp;
    if (!step) {
      return fail('Sign in again to continue.', setFlowError);
    }

    setSubmitState('running');
    try {
      const { error } = await step({ code: trimmed, trustDevice });
      if (!error) {
        reloadAdmin(takeSigninRedirect());
      } else if (error.code === 'INVALID_CODE') {
        fail(
          useBackupCode ? 'That backup code is incorrect or used.' : 'That code is incorrect.',
          setCodeError,
        );
      } else if (error.code === 'TWO_FACTOR_EXPIRED') {
        navigate('/signin', { replace: true });
      } else {
        fail(error.message ?? '', setFlowError);
      }
    } catch (error) {
      fail(
        describeUnexpectedError(error, 'There was a problem verifying the code. Please try again.'),
        setFlowError,
      );
    }
  };

  return (
    <AuthLayout>
      <form noValidate onSubmit={(event) => void verify(event)}>
        <Stack gap="lg">
          <AuthHeader title="Two-factor authentication">
            <p className="text-lg text-muted-foreground">
              {useBackupCode
                ? 'Enter one of the backup codes you saved when you set up your authenticator app.'
                : 'Enter the 6-digit code from your authenticator app.'}
            </p>
          </AuthHeader>
          <Field>
            <FieldLabel htmlFor="totp-code">
              {useBackupCode ? 'Backup code' : 'Authentication code'}
            </FieldLabel>
            <Input
              aria-invalid={Boolean(codeError) || undefined}
              autoComplete={useBackupCode ? 'off' : 'one-time-code'}
              data-1p-ignore={useBackupCode || undefined}
              data-test-input="totp-code"
              id="totp-code"
              inputMode={useBackupCode ? 'text' : 'numeric'}
              placeholder={useBackupCode ? 'xxxxx-xxxxx' : '• • • • • •'}
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
                setCodeError('');
                setSubmitState('idle');
              }}
            />
          </Field>
          <Inline align="center" gap="sm">
            <Checkbox
              checked={trustDevice}
              data-test-checkbox="trust-device"
              id="trust-device"
              onCheckedChange={(checked) => setTrustDevice(checked === true)}
            />
            <FieldLabel htmlFor="trust-device">Trust this device</FieldLabel>
          </Inline>
          <SubmitButton label="Verify →" state={submitState} accent />
          <Button
            data-test-button="toggle-backup-code"
            type="button"
            variant="link"
            onClick={() => {
              setUseBackupCode((current) => !current);
              setCode('');
              setCodeError('');
              setSubmitState('idle');
            }}
          >
            {useBackupCode ? 'Use your authenticator app' : 'Use a backup code'}
          </Button>
        </Stack>
      </form>
      <FlowMessage error={Boolean(flowError || codeError)}>{flowError || codeError}</FlowMessage>
    </AuthLayout>
  );
}
