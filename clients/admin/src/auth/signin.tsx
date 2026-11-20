import { type FormEvent, useEffect, useState } from 'react';
import { useNavigate } from '@tryghost/admin-x-framework';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import {
  Button,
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
import { describeUnexpectedError, useAuthClient, useSiteAuth } from './client/auth-client';
import { AuthHeader, AuthLayout, FlowMessage, SubmitButton, type SubmitState } from './auth-layout';
import { reloadAdmin } from './reload';
import { takeSigninRedirect } from './signin-redirect';
import { RecoveryForm, SsoButton } from './signin-sso';
import { clearSsoError, readSsoError } from './sso-errors';

export default function Signin() {
  const authClient = useAuthClient();
  const navigate = useNavigate();
  const { data: siteData } = useBrowseSite({ defaultErrorHandler: false });
  const { auth } = useSiteAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invalid, setInvalid] = useState<{ email?: boolean; password?: boolean }>({});
  // An SSO round trip that failed comes back here with `?error=`
  const [flowError, setFlowError] = useState(readSsoError);
  const [flowNotice, setFlowNotice] = useState('');
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [resetRequired, setResetRequired] = useState(false);
  // Set when sign-in is refused because SSO became required after /site/ was read
  const [ssoRequiredByServer, setSsoRequiredByServer] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);

  // SSO needs the Better Auth client; an older server sends no `auth` at all
  const ssoEnabled = Boolean(auth?.methods.sso.enabled && authClient.signIn.sso);
  const ssoRequired = ssoEnabled && (auth?.methods.sso.required || ssoRequiredByServer);

  // Read in the initializer, which StrictMode may run twice, then cleared once shown
  useEffect(clearSsoError, []);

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
        navigate('/signin/verify', {
          state: {
            twoFactorReason: data.twoFactorReason,
            twoFactorMethods: data.twoFactorMethods,
          },
        });
      } else if (data) {
        reloadAdmin(takeSigninRedirect());
      } else if (error.code === 'SSO_REQUIRED') {
        setSsoRequiredByServer(true);
        setFlowError(error.message ?? '');
        setSubmitState('idle');
      } else {
        // The Better Auth client can't tell which field is wrong, so it marks both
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

  if (ssoRequired) {
    return (
      <AuthLayout>
        <Stack gap="lg">
          <AuthHeader title={siteData?.site.title}>
            {!showRecovery && (
              <p className="text-lg text-muted-foreground">
                This site signs in with your organization’s single sign-on.
              </p>
            )}
          </AuthHeader>
          {showRecovery ? (
            <RecoveryForm onCancel={() => setShowRecovery(false)} />
          ) : (
            <>
              <SsoButton primary onError={setFlowError} />
              {/* Config-managed providers have no recovery codes */}
              {auth?.methods.sso.recovery && (
                <Button
                  data-test-button="use-recovery-code"
                  type="button"
                  variant="link"
                  onClick={() => {
                    setFlowError('');
                    setShowRecovery(true);
                  }}
                >
                  Use a recovery code
                </Button>
              )}
            </>
          )}
        </Stack>
        {!showRecovery && <FlowMessage error={Boolean(flowError)}>{flowError}</FlowMessage>}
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
          {ssoEnabled && <SsoButton primary={false} onError={setFlowError} />}
        </Stack>
      </form>
      <FlowMessage error={Boolean(flowError)}>{flowError || flowNotice}</FlowMessage>
    </AuthLayout>
  );
}
