import { type FormEvent, useState } from 'react';
import { useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import {
  Field,
  FieldLabel,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  LoadingIndicator,
} from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import { toast } from 'sonner';
import validator from 'validator';
import { describeUnexpectedError, useAuthClient } from './client/auth-client';
import { AuthHeader, AuthLayout, FlowMessage, SubmitButton, type SubmitState } from './auth-layout';
import { finishSignIn } from './finish-sign-in';
import {
  type PendingStep,
  clearPendingStep,
  pendingStepFor,
  rememberPendingStep,
} from './pending-sign-in';

export default function Signin() {
  const authClient = useAuthClient();
  const navigate = useNavigate();
  const { state } = useLocation() as {
    state: { expired?: boolean; appAdded?: boolean } | null;
  };
  const { data: siteData } = useBrowseSite({ defaultErrorHandler: false });

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invalid, setInvalid] = useState<{ email?: boolean; password?: boolean }>({});
  // Sent back from the code step when the pending sign-in ran out
  const [flowError, setFlowError] = useState(
    state?.expired ? 'Your sign-in timed out. Sign in again to continue.' : '',
  );
  // Sent back from setup when the app was added in another tab
  const [flowNotice, setFlowNotice] = useState(
    state?.appAdded
      ? 'Two-step verification is now on for your account. Sign in again with your app code.'
      : '',
  );
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [resetRequired, setResetRequired] = useState(false);

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    setFlowError('');

    const emailInvalid = !email.trim() || !validator.isEmail(email);
    const passwordBlank = !password.trim();
    if (emailInvalid || passwordBlank) {
      setInvalid({ email: emailInvalid, password: passwordBlank });
      setFlowError('Please fill out the form to sign in.');
      setSubmitState('failed');
      return;
    }

    setInvalid({});
    setSubmitState('running');
    const continueWith = (pending: PendingStep) => {
      rememberPendingStep(pending);
      navigate('/signin/verify', { state: pending });
    };

    try {
      clearPendingStep();
      const { data, error } = await authClient.signIn.email({ email, password });
      const pending = data && pendingStepFor(data);
      if (pending) {
        continueWith(pending);
      } else if (data) {
        finishSignIn();
      } else {
        // The Better Auth client can't say which field is wrong, so both are marked
        const both = error.code === 'INVALID_EMAIL_OR_PASSWORD';
        setInvalid({ email: both, password: both || error.code === 'INVALID_PASSWORD' });
        setFlowError(error.message ?? '');
        setResetRequired(error.code === 'PASSWORD_RESET_REQUIRED');
        setSubmitState('failed');
      }
    } catch (error) {
      toast.error(describeUnexpectedError(error, 'There was a problem on the server.'), {
        id: 'signin',
      });
      setSubmitState('failed');
    }
  };

  const sendPasswordReset = async () => {
    setFlowError('');
    setFlowNotice('');

    if (!validator.isEmail(email)) {
      setInvalid({ email: true });
      setFlowError('We need your email address to reset your password.');
      return;
    }

    setInvalid({});
    setIsSendingReset(true);
    try {
      const { error } = await authClient.requestPasswordReset({ email });
      if (error) {
        setFlowError(error.message ?? '');
      } else {
        setFlowNotice(
          "If that email address belongs to a staff user, we've sent password reset instructions.",
        );
      }
    } catch (error) {
      toast.error(
        describeUnexpectedError(error, 'There was a problem with the reset, please try again.'),
        { id: 'forgot-password' },
      );
    } finally {
      setIsSendingReset(false);
    }
  };

  if (resetRequired) {
    return (
      <AuthLayout>
        <AuthHeader title="Update your password.">
          <p className="text-lg text-muted-foreground">
            For security, you need to create a new password. An email has been sent to you with
            instructions.
          </p>
        </AuthHeader>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <form noValidate onSubmit={(event) => void signIn(event)}>
        <Stack gap="lg">
          <AuthHeader title={siteData?.site.title} />
          <Field>
            <FieldLabel htmlFor="identification">Email address</FieldLabel>
            <Input
              aria-invalid={invalid.email || undefined}
              autoCapitalize="off"
              autoComplete="username"
              autoCorrect="off"
              data-test-input="email"
              id="identification"
              name="identification"
              placeholder="jamie@example.com"
              type="email"
              value={email}
              onBlur={() =>
                setInvalid((current) => ({
                  ...current,
                  email: email.trim() !== '' && !validator.isEmail(email),
                }))
              }
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <InputGroup>
              <InputGroupInput
                aria-invalid={invalid.password || undefined}
                autoComplete="current-password"
                autoCorrect="off"
                data-test-input="password"
                id="password"
                name="password"
                placeholder="•••••••••••••••"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  disabled={isSendingReset}
                  onClick={() => void sendPasswordReset()}
                >
                  {isSendingReset ? <LoadingIndicator size="sm" /> : 'Forgot?'}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          </Field>
          <SubmitButton label="Sign in →" state={submitState} accent />
        </Stack>
      </form>
      <FlowMessage error={Boolean(flowError)}>{flowError || flowNotice}</FlowMessage>
    </AuthLayout>
  );
}
