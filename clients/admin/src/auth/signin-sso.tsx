import { type FormEvent, useState } from 'react';
import { getGhostPaths } from '@tryghost/admin-x-framework/helpers';
import { Button, Field, FieldLabel, Input } from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import { describeUnexpectedError, useAuthClient } from './client/auth-client';
import { FlowMessage, SubmitButton, type SubmitState } from './auth-layout';
import { leaveAdmin } from './leave-admin';
import { reloadAdmin } from './reload';
import { SSO_ERROR_DEFAULT } from './sso-errors';
import { takeSigninRedirect } from './signin-redirect';

const adminUrl = (route: string) =>
  `${window.location.origin}${getGhostPaths().adminRoot}#${route}`;

/** Opens the identity provider; it sends the browser back to the remembered route, or to sign in with an error. */
export function SsoButton({
  primary,
  onError,
}: {
  primary: boolean;
  onError: (message: string) => void;
}) {
  const authClient = useAuthClient();
  const [state, setState] = useState<SubmitState>('idle');

  const start = async () => {
    if (!authClient.signIn.sso) {
      return;
    }
    onError('');
    setState('running');
    try {
      const { data, error } = await authClient.signIn.sso({
        callbackURL: adminUrl(takeSigninRedirect()),
        errorCallbackURL: adminUrl('/signin'),
      });
      if (data) {
        // Kept running until the browser leaves
        leaveAdmin(data.url);
        return;
      }
      onError(error.message ?? SSO_ERROR_DEFAULT);
    } catch (error) {
      onError(describeUnexpectedError(error, SSO_ERROR_DEFAULT));
    }
    setState('failed');
  };

  return (
    <Button
      className="h-(--control-height) w-full"
      data-test-button="sso"
      disabled={state === 'running'}
      size="lg"
      type="button"
      variant={primary ? 'default' : 'outline'}
      onClick={() => void start()}
    >
      Sign in with SSO
    </Button>
  );
}

/**
 * The Owner's way in while Require SSO is on and the identity provider is
 * down: their password and one of the recovery codes shown when SSO was
 * required.
 */
export function RecoveryForm({ onCancel }: { onCancel: () => void }) {
  const authClient = useAuthClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [flowError, setFlowError] = useState('');
  const [submitState, setSubmitState] = useState<SubmitState>('idle');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFlowError('');
    if (!email.trim() || !password || !code.trim() || !authClient.ssoRecovery) {
      setFlowError('Please fill out the form to sign in.');
      setSubmitState('failed');
      return;
    }
    setSubmitState('running');
    try {
      const { error } = await authClient.ssoRecovery.signIn({
        email,
        password,
        code: code.trim(),
      });
      if (!error) {
        reloadAdmin(takeSigninRedirect());
        return;
      }
      setFlowError(error.message ?? '');
    } catch (error) {
      setFlowError(describeUnexpectedError(error, 'There was a problem on the server.'));
    }
    setSubmitState('failed');
  };

  return (
    <>
      <form noValidate onSubmit={(event) => void submit(event)}>
        <Stack gap="lg">
          <p className="text-muted-foreground">
            Only the site Owner can sign in with a recovery code.
          </p>
          <Field>
            <FieldLabel htmlFor="recovery-email">Email address</FieldLabel>
            <Input
              autoComplete="username"
              data-test-input="recovery-email"
              id="recovery-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="recovery-password">Password</FieldLabel>
            <Input
              autoComplete="current-password"
              data-test-input="recovery-password"
              id="recovery-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="recovery-code">Recovery code</FieldLabel>
            <Input
              autoCapitalize="off"
              autoComplete="off"
              data-test-input="recovery-code"
              id="recovery-code"
              placeholder="xxxx-xxxx-xxxx-xxxx"
              value={code}
              data-1p-ignore
              onChange={(event) => setCode(event.target.value)}
            />
          </Field>
          <SubmitButton label="Sign in →" state={submitState} accent />
          <Button type="button" variant="link" onClick={onCancel}>
            Back to single sign-on
          </Button>
        </Stack>
      </form>
      <FlowMessage error={Boolean(flowError)}>{flowError}</FlowMessage>
    </>
  );
}
