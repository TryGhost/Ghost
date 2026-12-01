import { type FormEvent, useEffect, useState } from 'react';
import { useNavigate } from '@tryghost/admin-x-framework';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { useStartTeamSso } from '@tryghost/admin-x-framework/api/team-sso';
import {
  Field,
  FieldLabel,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  LoadingIndicator,
  Button,
} from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import { toast } from 'sonner';
import validator from 'validator';
import { describeUnexpectedError, useAuthClient } from './client/auth-client';
import { AuthHeader, AuthLayout, FlowMessage, SubmitButton, type SubmitState } from './auth-layout';
import { reloadAdmin } from './reload';
import { takeSigninRedirect } from './signin-redirect';
import {
  adminUrlAt,
  clearTeamSsoError,
  describeTeamSsoError,
  leaveAdmin,
  readTeamSsoError,
} from './team-sso';

export default function Signin() {
  const authClient = useAuthClient();
  const navigate = useNavigate();
  const { data: siteData } = useBrowseSite({ defaultErrorHandler: false });

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invalid, setInvalid] = useState<{ email?: boolean; password?: boolean }>({});
  const { mutateAsync: startTeamSso, isPending: isStartingTeamSso } = useStartTeamSso();
  const teamSsoEnabled = siteData?.site.auth?.methods.sso.enabled === true;

  // A refused Team SSO sign-in comes back with `?error=`; read once, then cleared below
  const [flowError, setFlowError] = useState(() => {
    const code = readTeamSsoError();
    return code ? describeTeamSsoError(code) : '';
  });
  useEffect(() => {
    if (readTeamSsoError()) {
      clearTeamSsoError();
    }
  }, []);
  const [flowNotice, setFlowNotice] = useState('');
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
    try {
      const { data, error } = await authClient.signIn.email({ email, password });
      if (data && 'twoFactorRedirect' in data) {
        navigate('/signin/verify', { state: { twoFactorReason: data.twoFactorReason } });
      } else if (data) {
        reloadAdmin(takeSigninRedirect());
      } else {
        setInvalid({ password: error.code === 'INVALID_PASSWORD' });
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

  const signInWithTeamSso = async () => {
    setFlowError('');
    try {
      const { url } = await startTeamSso({
        callbackURL: adminUrlAt(takeSigninRedirect()),
        errorCallbackURL: adminUrlAt('/signin'),
      });
      leaveAdmin(url);
    } catch (error) {
      toast.error(describeUnexpectedError(error, "Single sign-on didn't work. Please try again."), {
        id: 'signin-sso',
      });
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
          {teamSsoEnabled && (
            <Button
              className="h-(--control-height) w-full"
              data-test-button="sign-in-sso"
              disabled={isStartingTeamSso}
              size="lg"
              type="button"
              variant="outline"
              onClick={() => void signInWithTeamSso()}
            >
              {isStartingTeamSso ? <LoadingIndicator size="sm" /> : 'Sign in with SSO'}
            </Button>
          )}
        </Stack>
      </form>
      <FlowMessage error={Boolean(flowError)}>{flowError || flowNotice}</FlowMessage>
    </AuthLayout>
  );
}
