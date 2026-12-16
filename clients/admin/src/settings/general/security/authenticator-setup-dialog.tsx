import { useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Banner,
  Button,
  CopyField,
  CopyFieldActions,
  CopyFieldContent,
  CopyFieldCopyButton,
  CopyFieldLabel,
  CopyFieldValue,
  Link,
  LoadingIndicator,
} from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import {
  type TwoFactorSetupResponseType,
  readTwoFactorError,
  useVerifyTwoFactorSetup,
} from '@tryghost/admin-x-framework/api/two-factor';
import { BackupCodes } from '@/shared/two-step/backup-codes';
import { CodeInput, type CodeInputHandle } from '@/shared/two-step/code-input';
import { QrCode } from '@/shared/two-step/qr-code';
import { codeErrorMessage } from './two-factor-messages';

type SetupStep = 'scan' | 'confirm' | 'codes';

function StepHeading({ step, title }: { step: number; title: string }) {
  return (
    <AlertDialogHeader>
      <AlertDialogDescription>Step {step} of 3</AlertDialogDescription>
      <AlertDialogTitle>{title}</AlertDialogTitle>
    </AlertDialogHeader>
  );
}

/** The key in groups of four, as authenticator apps show it */
function groupKey(secret: string) {
  return secret.replace(/(.{4})(?=.)/g, '$1 ');
}

function ScanStep({
  setup,
  onCancel,
  onNext,
}: {
  setup: TwoFactorSetupResponseType;
  onCancel: () => void;
  onNext: () => void;
}) {
  return (
    <Stack gap="lg">
      <StepHeading step={1} title="Scan the QR code" />
      <Inline align="start" gap="lg" wrap>
        {/* Dark on light in either theme, so every scanner reads it */}
        <div className="rounded-lg border border-border-default bg-white p-3 text-black">
          <QrCode
            className="size-40"
            label="QR code for your authenticator app"
            value={setup.totpURI}
          />
        </div>
        <Stack className="min-w-0 flex-1" gap="md">
          <Text size="md">Open your authenticator app, add a new account, and scan this code.</Text>
          <CopyField value={setup.secret}>
            <CopyFieldLabel>Can’t scan? Enter this key instead:</CopyFieldLabel>
            {/* The whole key wraps, since people type it in on another device */}
            <CopyFieldContent className="h-auto py-2">
              <CopyFieldValue className="flex-1 font-mono tracking-wider break-words whitespace-normal! text-foreground">
                {groupKey(setup.secret)}
              </CopyFieldValue>
              {/* Beside the key and always shown, so it never covers part of it */}
              <CopyFieldActions className="static shrink-0 translate-y-0 md:pointer-events-auto md:opacity-100">
                <CopyFieldCopyButton />
              </CopyFieldActions>
            </CopyFieldContent>
          </CopyField>
        </Stack>
      </Inline>
      <AlertDialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button onClick={onNext}>Next</Button>
      </AlertDialogFooter>
    </Stack>
  );
}

function ConfirmStep({ onBack, onVerified }: { onBack: () => void; onVerified: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [wrongCode, setWrongCode] = useState(false);
  const codeInput = useRef<CodeInputHandle>(null);
  const { mutateAsync: verifySetup, isPending } = useVerifyTwoFactorSetup();

  const verify = async (value = code) => {
    setError('');
    try {
      await verifySetup({ code: value });
      onVerified();
    } catch (e) {
      setError(codeErrorMessage(e));
      setWrongCode(readTwoFactorError(e).code === 'INVALID_CODE');
      codeInput.current?.clear();
      setCode('');
    }
  };

  return (
    <Stack gap="lg">
      <StepHeading step={2} title="Confirm with a code" />
      <Text size="md">Enter the 6-digit code your app shows for this site.</Text>
      <CodeInput
        ref={codeInput}
        disabled={isPending}
        invalid={Boolean(error)}
        autoFocus
        onChange={(value) => {
          setCode(value);
          setError('');
        }}
        onComplete={(value) => void verify(value)}
      />
      {error && (
        <Banner role="alert" variant="destructive">
          <Stack gap="xs">
            <Text size="md">
              {error}
              {wrongCode &&
                ' If it keeps failing, check that your phone’s clock is set automatically.'}
            </Text>
            <Link className="self-start text-sm" asChild>
              <button type="button" onClick={onBack}>
                Scan the QR code again
              </button>
            </Link>
          </Stack>
        </Banner>
      )}
      <AlertDialogFooter>
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
        <Button disabled={isPending || code.length !== 6} onClick={() => void verify()}>
          {isPending ? <LoadingIndicator color="light" size="sm" /> : 'Verify'}
        </Button>
      </AlertDialogFooter>
    </Stack>
  );
}

type SetupProps = {
  setup: TwoFactorSetupResponseType;
  siteTitle: string;
  onCancel: () => void;
  onFinish: () => void;
};

// Mounts fresh on each open, so every open starts at the QR code
function SetupSteps({
  setup,
  siteTitle,
  onCancel,
  onFinish,
  onStep,
}: SetupProps & {
  onStep: (step: SetupStep) => void;
}) {
  const [step, setStepState] = useState<SetupStep>('scan');
  const setStep = (next: SetupStep) => {
    setStepState(next);
    onStep(next);
  };

  if (step === 'scan') {
    return <ScanStep setup={setup} onCancel={onCancel} onNext={() => setStep('confirm')} />;
  }
  if (step === 'confirm') {
    return <ConfirmStep onBack={() => setStep('scan')} onVerified={() => setStep('codes')} />;
  }
  return (
    <Stack gap="lg">
      <StepHeading step={3} title="Save your backup codes" />
      <BackupCodes codes={setup.backupCodes} siteTitle={siteTitle} onFinish={onFinish} />
    </Stack>
  );
}

/**
 * Adding an authenticator app, over the staff profile. An AlertDialog, so it
 * sits above the profile's modal layer and a click outside doesn't close it.
 */
export function AuthenticatorSetupDialog({
  setup,
  ...props
}: Omit<SetupProps, 'setup'> & { setup: TwoFactorSetupResponseType | null }) {
  // Once the app is on, the codes can't be dismissed unseen
  const [onCodes, setOnCodes] = useState(false);

  return (
    <AlertDialog
      open={Boolean(setup)}
      onOpenChange={(next) => {
        if (!next && !onCodes) {
          props.onCancel();
        }
      }}
    >
      <AlertDialogContent
        // One column no wider than the dialog, so the long key truncates instead of widening it
        className="grid-cols-[minmax(0,1fr)]"
        onEscapeKeyDown={(event) => {
          // Escape closes only this dialog, not the staff profile behind it
          event.stopPropagation();
          if (onCodes) {
            event.preventDefault();
          }
        }}
      >
        {setup && (
          <SetupSteps
            {...props}
            setup={setup}
            onFinish={() => {
              setOnCodes(false);
              props.onFinish();
            }}
            onStep={(step) => setOnCodes(step === 'codes')}
          />
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
