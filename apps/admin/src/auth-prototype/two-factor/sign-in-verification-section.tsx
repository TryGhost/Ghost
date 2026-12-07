import { useState } from 'react';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  RadioGroup,
  RadioGroupItem,
  Separator,
  Switch,
} from '@tryghost/shade/components';
import { formatNumber } from '@tryghost/shade/utils';
import { toast } from 'sonner';
import useStaffUsers from '@/settings/hooks/use-staff-users';
import { useGlobalData } from '@/settings/providers/global-data-context';
import {
  type DemoState,
  isSsoInUse,
  updatePolicy,
  useDemoState,
} from '@/auth-prototype/demo-store';
import { SecuritySubsection } from '@/auth-prototype/security-subsection';
import { getProvider } from '@/auth-prototype/sso/providers';
import { RequireTwoStepDialog } from './require-two-step-dialog';
import { staffSignInMethod } from './staff-method';

type Method = DemoState['policy']['method'];

/**
 * Settings > Security: how staff confirm it's them after their password.
 * Two separate questions: which code counts (the radio), and how often
 * they're asked (the switch). Setting up an app stays on each person's profile.
 */
export function SignInVerificationSection() {
  const demo = useDemoState();
  const { currentUser } = useGlobalData();
  const { users } = useStaffUsers();
  const [confirming, setConfirming] = useState(false);

  // Staff on SSO aren't counted: their provider handles the second step.
  const affected = users.filter((user) => staffSignInMethod(user, currentUser.id, demo) !== 'sso');
  const withApp = affected.filter(
    (user) => staffSignInMethod(user, currentUser.id, demo) === 'app',
  );
  const withoutApp = affected
    .filter((user) => staffSignInMethod(user, currentUser.id, demo) === 'email')
    .map((user) => user.email);
  const ssoProviderName = isSsoInUse(demo) ? getProvider(demo.sso.provider).shortName : null;
  const { method, askEverySignin } = demo.policy;

  const options: { value: Method; label: string; description: string }[] = [
    {
      value: 'email-or-app',
      label: 'Email or authenticator app',
      description:
        'Staff who’ve set up an authenticator app use it. Everyone else gets a code by email.',
    },
    {
      value: 'app-only',
      label: 'Authenticator app only',
      description: `Everyone needs an app like 1Password or Authy. Anyone who hasn’t set one up does it next time they sign in. ${formatNumber(withApp.length)} of ${formatNumber(affected.length)} staff have it on.${ssoProviderName ? ` Staff on ${ssoProviderName} aren’t affected.` : ''}`,
    },
  ];

  return (
    <>
      <SecuritySubsection title="Sign-in verification">
        <RadioGroup
          aria-label="Sign-in verification"
          name="sign-in-verification"
          value={method}
          onValueChange={(value) => {
            if (value === 'app-only') {
              // Confirm first: it changes how everyone without an app signs in.
              setConfirming(true);
            } else {
              updatePolicy({ method: 'email-or-app' });
              toast.success('Staff can use email codes again', {
                description: 'Anyone who set up an authenticator app keeps using it.',
              });
            }
          }}
        >
          {options.map((option) => {
            const id = `auth-prototype-verification-${option.value}`;
            return (
              <Field
                key={option.value}
                className="has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-0"
                orientation="horizontal"
              >
                <RadioGroupItem id={id} value={option.value} />
                {/* Title and description both select the option, with no dead
                    gap between them: the title's padding replaces the gap. */}
                <FieldContent className="gap-0">
                  <FieldLabel className="w-full cursor-pointer pb-0.5" htmlFor={id}>
                    {option.label}
                  </FieldLabel>
                  <FieldDescription>
                    <label className="block cursor-pointer" htmlFor={id}>
                      {option.description}
                    </label>
                  </FieldDescription>
                </FieldContent>
              </Field>
            );
          })}
        </RadioGroup>
        {/* Same row as Settings > Analytics toggles, like "Member sources". */}
        <div>
          <Separator />
          <Field className="py-4" orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="auth-prototype-ask-every-signin">
                Ask on every sign-in
              </FieldLabel>
              <FieldDescription>
                When off, staff are only asked on a device Ghost hasn’t seen before.
              </FieldDescription>
            </FieldContent>
            <Switch
              checked={askEverySignin}
              id="auth-prototype-ask-every-signin"
              onCheckedChange={(checked) => updatePolicy({ askEverySignin: checked })}
            />
          </Field>
        </div>
      </SecuritySubsection>
      <RequireTwoStepDialog
        open={confirming}
        ssoProviderName={ssoProviderName}
        withoutTwoStep={withoutApp}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          updatePolicy({ method: 'app-only' });
          toast.success('Staff now need an authenticator app', {
            description: withoutApp.length
              ? `We’ve emailed ${formatNumber(withoutApp.length)} staff to set one up.`
              : undefined,
          });
        }}
      />
    </>
  );
}
