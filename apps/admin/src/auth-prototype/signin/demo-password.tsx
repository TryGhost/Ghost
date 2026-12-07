import { type FormEvent, useState } from 'react';
import { useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { Field, FieldLabel, Input, Link } from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import { AuthHeader, FlowMessage, SubmitButton, type SubmitState } from '@/auth/auth-layout';
import { getDemoState, isSsoInUse } from '@/auth-prototype/demo-store';
import { fakeDelay } from '@/auth-prototype/fake';
import { useSiteTitle } from '@/auth-prototype/people';
import { DemoShell, EmailChip } from './demo-shell';
import { getDemoEmail } from './session';

/** The password step for emails outside the SSO domains (E0), and the owner's fallback (E2). */
export default function DemoPassword() {
  const navigate = useNavigate();
  const location = useLocation() as { state: { owner?: boolean } | null };
  const siteTitle = useSiteTitle();
  const email = getDemoEmail();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [state, setState] = useState<SubmitState>('idle');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password) {
      setError('Enter your password');
      setState('failed');
      return;
    }
    setError('');
    setState('running');
    await fakeDelay();
    // Anything works as the password. What comes next follows Settings > Security.
    const demo = getDemoState();
    const { twoFactor, policy, signinScenario } = demo;
    // The owner's way round SSO always needs a code.
    const ssoOwner = Boolean(location.state?.owner) && isSsoInUse(demo);
    if (policy.method === 'app-only' && twoFactor.method !== 'app') {
      // The site needs an app and this person hasn't set one up: they do it now.
      navigate('/auth-demo/setup-two-step', { state: location.state });
    } else if (!ssoOwner && !policy.askEverySignin && !signinScenario.newDevice) {
      // A device Ghost knows, and the site doesn't ask every time: straight in.
      navigate('/auth-demo/done', { state: { via: 'password' } });
    } else if (twoFactor.method === 'app') {
      // Anyone with an app uses it. No falling back to the weaker email code.
      navigate('/auth-demo/code', { state: location.state });
    } else {
      const reason = ssoOwner ? 'owner' : policy.askEverySignin ? 'every-time' : 'new-device';
      navigate('/auth-demo/email-code', { state: { ...location.state, reason } });
    }
  };

  return (
    <DemoShell>
      <form noValidate onSubmit={(event) => void submit(event)}>
        <Stack gap="lg">
          <AuthHeader title={`Sign in to ${siteTitle}`}>
            <EmailChip email={email} />
          </AuthHeader>
          <Field>
            <FieldLabel htmlFor="demo-password">Password</FieldLabel>
            <Input
              aria-invalid={Boolean(error) || undefined}
              autoComplete="off"
              id="demo-password"
              placeholder="Any password works"
              type="password"
              value={password}
              autoFocus
              data-1p-ignore
              onChange={(event) => {
                setPassword(event.target.value);
                setError('');
                setState('idle');
              }}
            />
          </Field>
          <SubmitButton label="Sign in →" showRetry={false} state={state} accent />
          <Link
            className="self-center text-sm"
            href="#"
            onClick={(event) => event.preventDefault()}
          >
            Forgot password?
          </Link>
        </Stack>
      </form>
      <FlowMessage error={Boolean(error)}>{error}</FlowMessage>
    </DemoShell>
  );
}
