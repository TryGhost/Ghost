import { type FormEvent, type RefObject, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@tryghost/shade/components';
import { editorReauthDialog } from '@tryghost/test-data/selectors/editor';
import { ResendCodeButton } from '@/auth/api';
import { describeUnexpectedError, useAuthClient } from '@/auth/client/auth-client';
import { EDITOR_CONFIRM_DIALOG_LAYER } from '@/editor/layering';

export interface ReauthDialogProps {
  open: boolean;
  /** The signed-in writer's email, which the session is re-created for. */
  email: string;
  onSucceeded: () => void;
  onAbandoned: () => void;
}

type Step =
  | { kind: 'password' }
  | { kind: 'verify'; newDevice: boolean }
  // An authenticator app's code, where the user has one
  | { kind: 'app' };

const PASSWORD_REQUIRED = 'Please enter a password';
const SIGN_IN_FAILED = 'Couldn’t sign in. Please try again.';
const CODE_REQUIRED = 'Verification code is required';
const CODE_FORMAT = 'Verification code must be 6 numbers';
const CODE_INCORRECT = 'Your verification code is incorrect.';
const VERIFY_FAILED = 'There was a problem verifying the code. Please try again.';
const CODE_SENT = 'A new verification code has been sent to your email.';
// Setting up an app takes the sign-in screen, which keeps the session held until it's done
const SETUP_REQUIRED =
  'This site now requires two-step verification. Sign in to Ghost in a new tab to set up an authenticator app, then sign in here again.';

interface ReauthFormProps {
  email: string;
  passwordRef: RefObject<HTMLInputElement>;
  onSucceeded: () => void;
}

// Mounted only while the dialog is open, so every opening starts from the password step.
function ReauthForm({ email, passwordRef, onSucceeded }: ReauthFormProps) {
  const authClient = useAuthClient();
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const tokenRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (step.kind !== 'password') {
      tokenRef.current?.focus();
    }
  }, [step.kind]);

  const submitPassword = async () => {
    if (!password) {
      setError(PASSWORD_REQUIRED);
      return;
    }
    setSubmitting(true);
    try {
      const { data, error: signInError } = await authClient.signIn.email({ email, password });
      if (!mounted.current) {
        return;
      }
      if (signInError) {
        setError(signInError.message ?? SIGN_IN_FAILED);
      } else if ('twoFactorSetupRequired' in data) {
        setError(SETUP_REQUIRED);
      } else if ('twoFactorRedirect' in data) {
        // An emailed code has already been sent.
        setStep(
          data.twoFactorMethods.includes('totp')
            ? { kind: 'app' }
            : { kind: 'verify', newDevice: data.twoFactorReason !== 'required' },
        );
      } else {
        onSucceeded();
      }
    } catch (caught) {
      if (mounted.current) {
        setError(describeUnexpectedError(caught, SIGN_IN_FAILED));
      }
    } finally {
      if (mounted.current) {
        setSubmitting(false);
      }
    }
  };

  const submitToken = async () => {
    const trimmed = token.trim();
    if (!trimmed) {
      setError(CODE_REQUIRED);
      return;
    }
    if (!/^\d{6}$/.test(trimmed)) {
      setError(CODE_FORMAT);
      return;
    }
    setSubmitting(true);
    try {
      const verifyTotp = authClient.twoFactor.verifyTotp;
      const { data, error: verifyError } =
        step.kind === 'app' && verifyTotp
          ? await verifyTotp({ code: trimmed })
          : await authClient.twoFactor.verifyOtp({ code: trimmed });
      if (!mounted.current) {
        return;
      }
      if (!verifyError && 'twoFactorSetupRequired' in data) {
        setStep({ kind: 'password' });
        setError(SETUP_REQUIRED);
      } else if (!verifyError) {
        onSucceeded();
      } else if (verifyError.code === 'INVALID_CODE') {
        setError(CODE_INCORRECT);
      } else {
        setError(verifyError.message ?? VERIFY_FAILED);
      }
    } catch (caught) {
      if (mounted.current) {
        setError(describeUnexpectedError(caught, VERIFY_FAILED));
      }
    } finally {
      if (mounted.current) {
        setSubmitting(false);
      }
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) {
      return;
    }
    setError(null);
    void (step.kind === 'password' ? submitPassword() : submitToken());
  };

  if (step.kind !== 'password') {
    const app = step.kind === 'app';
    return (
      <form noValidate onSubmit={onSubmit}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {app
              ? 'Enter your code'
              : step.newDevice
                ? 'Verify it’s really you'
                : '2FA confirmation'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {app
              ? 'Open your authenticator app and enter its 6-digit code.'
              : step.newDevice
                ? 'It looks like you’re signing in from a new device. A 6-digit sign-in verification code has been sent to your email to keep your account safe.'
                : 'Enter the sign-in verification code sent to your email.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <FieldGroup className="py-6">
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor="reauth-token">
              {app ? 'Authenticator code' : 'Verification code'}
            </FieldLabel>
            <InputGroup>
              <InputGroupInput
                ref={tokenRef}
                aria-invalid={error ? true : undefined}
                autoComplete="one-time-code"
                id="reauth-token"
                inputMode="numeric"
                name="token"
                pattern="[0-9]*"
                placeholder="• • • • • •"
                value={token}
                data-1p-ignore
                onChange={(event) => {
                  setError(null);
                  setToken(event.target.value);
                }}
              />
              {!app && (
                <InputGroupAddon align="inline-end">
                  <ResendCodeButton onError={setError} onSent={() => toast.success(CODE_SENT)} />
                </InputGroupAddon>
              )}
            </InputGroup>
            {error && <FieldError>{error}</FieldError>}
          </Field>
        </FieldGroup>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button disabled={submitting} variant="outline">
              Cancel
            </Button>
          </AlertDialogCancel>
          <Button disabled={submitting} type="submit">
            {submitting ? 'Verifying…' : 'Verify'}
          </Button>
        </AlertDialogFooter>
      </form>
    );
  }

  return (
    <form noValidate onSubmit={onSubmit}>
      <AlertDialogHeader>
        <AlertDialogTitle>Are you still here?</AlertDialogTitle>
        <AlertDialogDescription>
          Your authenticated session expired. Enter your password to continue where you left off.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <FieldGroup className="gap-4 py-6">
        <Field>
          <FieldLabel htmlFor="reauth-email">Email</FieldLabel>
          <Input
            autoComplete="username"
            id="reauth-email"
            name="username"
            type="email"
            value={email}
            readOnly
          />
        </Field>
        <Field data-invalid={error ? true : undefined}>
          <FieldLabel htmlFor="reauth-password">Password</FieldLabel>
          <Input
            ref={passwordRef}
            aria-invalid={error ? true : undefined}
            autoComplete="current-password"
            id="reauth-password"
            name="password"
            placeholder="•••••••••••••••"
            type="password"
            value={password}
            onChange={(event) => {
              setError(null);
              setPassword(event.target.value);
            }}
          />
          {error && <FieldError>{error}</FieldError>}
        </Field>
      </FieldGroup>
      <AlertDialogFooter>
        <AlertDialogCancel asChild>
          <Button disabled={submitting} variant="outline">
            Cancel
          </Button>
        </AlertDialogCancel>
        <Button disabled={submitting} type="submit">
          {submitting ? 'Authenticating…' : 'Sign in'}
        </Button>
      </AlertDialogFooter>
    </form>
  );
}

/** Escape and Cancel abandon; the backdrop does nothing. */
export function ReauthDialog({ open, email, onSucceeded, onAbandoned }: ReauthDialogProps) {
  const passwordRef = useRef<HTMLInputElement>(null);

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onAbandoned();
        }
      }}
    >
      <AlertDialogContent
        className={EDITOR_CONFIRM_DIALOG_LAYER}
        data-testid={editorReauthDialog}
        overlayClassName={EDITOR_CONFIRM_DIALOG_LAYER}
        // The alert dialog would focus Cancel; the writer is here to type a password.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          passwordRef.current?.focus();
        }}
      >
        <ReauthForm email={email} passwordRef={passwordRef} onSucceeded={onSucceeded} />
      </AlertDialogContent>
    </AlertDialog>
  );
}
