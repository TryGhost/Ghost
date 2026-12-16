import { act, fireEvent, render, screen } from '@testing-library/react';
import type { AuthResult, SignInData } from '@/auth/client/auth-client';
import { deferred } from '@/utils/deferred';
import { ReauthDialog } from './reauth-dialog';

const {
  signIn: signInEmail,
  verifyOtp,
  verifyTotp,
} = vi.hoisted(() => ({
  signIn: vi.fn(),
  verifyOtp: vi.fn(),
  verifyTotp: vi.fn(),
}));

// Either client; the acceptance specs run the dialog against each one's server.
vi.mock('@/auth/client/auth-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/auth/client/auth-client')>()),
  useAuthClient: () => ({ signIn: { email: signInEmail }, twoFactor: { verifyOtp, verifyTotp } }),
}));

// Resend needs the app's providers; the acceptance specs exercise it.
vi.mock('@/auth/api', () => ({ ResendCodeButton: () => null }));

const EMAIL = 'owner@example.com';

const signedIn: AuthResult<SignInData> = { data: { redirect: false }, error: null };

function wrongPassword(): AuthResult<SignInData> {
  return {
    data: null,
    error: {
      status: 422,
      statusText: 'Unprocessable Entity',
      code: 'INVALID_PASSWORD',
      message: 'Your password is incorrect.',
    },
  };
}

function codeSent(twoFactorReason: 'required' | 'new-device'): AuthResult<SignInData> {
  return {
    data: { twoFactorRedirect: true, twoFactorMethods: ['otp'], twoFactorReason },
    error: null,
  };
}

function wrongCode() {
  return {
    data: null,
    error: { status: 401, statusText: 'Unauthorized', code: 'INVALID_CODE' },
  };
}

function renderDialog(overrides: { open?: boolean } = {}) {
  const onSucceeded = vi.fn();
  const onAbandoned = vi.fn();
  render(
    <ReauthDialog
      email={EMAIL}
      open={overrides.open ?? true}
      onAbandoned={onAbandoned}
      onSucceeded={onSucceeded}
    />,
  );
  return { onSucceeded, onAbandoned };
}

/** Lets a settled mutation promise reach the component. */
async function settle() {
  await act(() => Promise.resolve());
}

async function signIn(password: string) {
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await settle();
}

async function verify(token: string) {
  fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: token } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
  await settle();
}

async function reachCodeStep(reason: 'required' | 'new-device') {
  signInEmail.mockResolvedValueOnce(codeSent(reason));
  const handle = renderDialog();
  await signIn('hunter22');
  await screen.findByLabelText('Verification code');
  return handle;
}

describe('ReauthDialog', () => {
  beforeEach(() => {
    signInEmail.mockReset();
    verifyOtp.mockReset();
    verifyTotp.mockReset();
  });

  it('asks a writer with an authenticator app for its code', async () => {
    signInEmail.mockResolvedValueOnce({
      data: { twoFactorRedirect: true, twoFactorMethods: ['totp'] },
      error: null,
    });
    verifyTotp.mockResolvedValueOnce({ data: { redirect: false }, error: null });
    const { onSucceeded } = renderDialog();
    await signIn('hunter22');

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Enter your code');
    fireEvent.change(screen.getByLabelText('Authenticator code'), { target: { value: '135790' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await settle();

    expect(verifyTotp).toHaveBeenCalledWith({ code: '135790' });
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(onSucceeded).toHaveBeenCalledTimes(1);
  });

  it('sends a writer who must set up an app to sign-in, after the password', async () => {
    signInEmail.mockResolvedValueOnce({ data: { twoFactorSetupRequired: true }, error: null });
    const { onSucceeded } = renderDialog();

    await signIn('hunter22');

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Sign in to Ghost in a new tab to set up an authenticator app',
    );
    expect(onSucceeded).not.toHaveBeenCalled();
  });

  it('sends a writer who must set up an app to sign-in, after the emailed code', async () => {
    const { onSucceeded } = await reachCodeStep('new-device');
    verifyOtp.mockResolvedValueOnce({
      data: { status: true, twoFactorSetupRequired: true },
      error: null,
    });

    await verify('123456');

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Sign in to Ghost in a new tab to set up an authenticator app',
    );
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(onSucceeded).not.toHaveBeenCalled();
  });

  it('renders nothing while closed', () => {
    renderDialog({ open: false });

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('asks for the password with the email already filled in', () => {
    renderDialog();

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Are you still here?');
    expect(screen.getByLabelText('Email')).toHaveValue(EMAIL);
    expect(screen.getByLabelText('Email')).toHaveAttribute('readonly');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('refuses an empty password without a request', async () => {
    const { onSucceeded } = renderDialog();

    await signIn('');

    expect(screen.getByRole('alert')).toHaveTextContent('Please enter a password');
    expect(signInEmail).not.toHaveBeenCalled();
    expect(onSucceeded).not.toHaveBeenCalled();
  });

  it('signs in with only the email and password and reports success', async () => {
    signInEmail.mockResolvedValueOnce(signedIn);
    const { onSucceeded, onAbandoned } = renderDialog();

    await signIn('hunter22');

    expect(signInEmail).toHaveBeenCalledTimes(1);
    expect(signInEmail).toHaveBeenCalledWith({ email: EMAIL, password: 'hunter22' });
    expect(onSucceeded).toHaveBeenCalledTimes(1);
    expect(onAbandoned).not.toHaveBeenCalled();
  });

  it('holds the form while the sign-in is in flight', async () => {
    const pending = deferred<AuthResult<SignInData>>();
    signInEmail.mockReturnValueOnce(pending.promise);
    const { onSucceeded } = renderDialog();

    await signIn('hunter22');

    const submit = screen.getByRole('button', { name: 'Authenticating…' });
    expect(submit).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(onSucceeded).not.toHaveBeenCalled();

    pending.resolve(signedIn);
    await settle();

    expect(onSucceeded).toHaveBeenCalledTimes(1);
  });

  it('names a wrong password and keeps asking', async () => {
    signInEmail.mockResolvedValueOnce(wrongPassword());
    const { onSucceeded } = renderDialog();

    await signIn('nope');

    expect(screen.getByRole('alert')).toHaveTextContent('Your password is incorrect.');
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(onSucceeded).not.toHaveBeenCalled();
  });

  it('falls back to a generic message when the failure carries none', async () => {
    signInEmail.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    renderDialog();

    await signIn('hunter22');

    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t sign in. Please try again.');
  });

  it('clears the error as the writer types again', async () => {
    signInEmail.mockResolvedValueOnce(wrongPassword());
    renderDialog();
    await signIn('nope');

    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'n' } });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('asks for the emailed code when the site requires one', async () => {
    const { onSucceeded } = await reachCodeStep('required');

    expect(screen.getByRole('alertdialog')).toHaveTextContent('2FA confirmation');
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      'Enter the sign-in verification code sent to your email.',
    );
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(onSucceeded).not.toHaveBeenCalled();
  });

  it('says so when the code is for a new device', async () => {
    await reachCodeStep('new-device');

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Verify it’s really you');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('signing in from a new device');
  });

  it('refuses a code that is not six digits without a request', async () => {
    await reachCodeStep('required');

    await verify('');
    expect(screen.getByRole('alert')).toHaveTextContent('Verification code is required');

    await verify('12ab');
    expect(screen.getByRole('alert')).toHaveTextContent('Verification code must be 6 numbers');
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it('names a wrong code and stays on the code step', async () => {
    verifyOtp.mockResolvedValueOnce(wrongCode());
    const { onSucceeded } = await reachCodeStep('required');

    await verify('000000');

    expect(verifyOtp).toHaveBeenCalledWith({ code: '000000' });
    expect(screen.getByRole('alert')).toHaveTextContent('Your verification code is incorrect.');
    expect(screen.getByLabelText('Verification code')).toBeInTheDocument();
    expect(onSucceeded).not.toHaveBeenCalled();
  });

  it('reports success once the code is accepted', async () => {
    verifyOtp.mockResolvedValueOnce({ data: { status: true }, error: null });
    const { onSucceeded } = await reachCodeStep('required');

    await verify(' 123456 ');

    expect(verifyOtp).toHaveBeenCalledWith({ code: '123456' });
    expect(onSucceeded).toHaveBeenCalledTimes(1);
  });

  it('abandons from the cancel button', () => {
    const { onSucceeded, onAbandoned } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onAbandoned).toHaveBeenCalledTimes(1);
    expect(onSucceeded).not.toHaveBeenCalled();
    expect(signInEmail).not.toHaveBeenCalled();
  });

  it('abandons on Escape and ignores a click outside', () => {
    const { onAbandoned } = renderDialog();

    fireEvent.pointerDown(document.body);
    expect(onAbandoned).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });

    expect(onAbandoned).toHaveBeenCalledTimes(1);
  });
});
