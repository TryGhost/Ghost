import React, { useState } from 'react';
import TopLevelGroup from '@/settings/components/top-level-group';
import useStaffUsers from '@/settings/hooks/use-staff-users';
import { Label, Separator, Switch } from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { formatNumber } from '@tryghost/shade/utils';
import { getSettingValue, useEditSettings } from '@tryghost/admin-x-framework/api/settings';
import { hasAdminAccess } from '@tryghost/admin-x-framework/api/users';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';
import { toast } from 'sonner';
import { useGlobalData } from '@/settings/providers/global-data-context';
import { withErrorBoundary } from '@/settings/components/with-error-boundary';
import { RequireTwoStepDialog } from './require-two-step-dialog';
import { useStaffTwoFactorAvailable } from './use-staff-two-factor';

function SwitchRow({
  id,
  title,
  description,
  checked,
  onCheckedChange,
}: {
  id: string;
  title: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <Inline align="start" gap="lg" justify="between">
      <Stack gap="xs">
        <Label className="text-md font-semibold" htmlFor={id}>
          {title}
        </Label>
        <Text size="sm" tone="secondary">
          {description}
        </Text>
      </Stack>
      <Switch checked={checked} id={id} onCheckedChange={onCheckedChange} />
    </Inline>
  );
}

/** The site-wide two-step rules. Each person sets up their own app on their profile. */
function TwoStepPolicy() {
  const { settings, config } = useGlobalData();
  const { users, hasNextPage } = useStaffUsers();
  const { mutateAsync: editSettings } = useEditSettings();
  const handleError = useHandleError();
  const [confirming, setConfirming] = useState(false);

  const requireTwoStep = getSettingValue<boolean>(settings, 'require_two_factor') === true;
  const emailEverySignIn = getSettingValue<boolean>(settings, 'require_email_mfa') === true;

  // Suspended staff can't sign in, so they aren't counted. Counts need every
  // page of staff, which the Staff list loads as it scrolls.
  const staff = users.filter((user) => user.status !== 'inactive');
  const statusKnown =
    !hasNextPage &&
    staff.length > 0 &&
    staff.every((user) => typeof user.two_factor_enabled === 'boolean');
  const withTwoStep = staff.filter((user) => user.two_factor_enabled === true).length;
  const withoutTwoStep = statusKnown
    ? staff.filter((user) => user.two_factor_enabled === false).map((user) => user.email)
    : null;

  const save = async (key: string, value: boolean) => {
    try {
      await editSettings([{ key, value }]);
      return true;
    } catch (error) {
      handleError(error);
      return false;
    }
  };

  return (
    <>
      <Stack gap="lg">
        <SwitchRow
          checked={requireTwoStep}
          description={`Staff need an authenticator app to sign in.${statusKnown ? ` ${formatNumber(withTwoStep)} of ${formatNumber(staff.length)} have it on.` : ''}`}
          id="security-require-two-step"
          title="Require two-step verification for all staff"
          onCheckedChange={(checked) => {
            if (checked) {
              setConfirming(true);
              return;
            }
            void save('require_two_factor', false).then((saved) => {
              if (saved) {
                toast.success('Two-step verification is no longer required', {
                  description: 'Staff who turned it on keep using it.',
                });
              }
            });
          }}
        />
        {!requireTwoStep && config.security?.staffDeviceVerification && (
          <>
            <Separator />
            <SwitchRow
              checked={emailEverySignIn}
              description="For staff without an authenticator app. Otherwise Ghost only emails a code when someone signs in on a new device."
              id="security-email-every-sign-in"
              title="Email a code on every sign-in"
              onCheckedChange={(checked) => void save('require_email_mfa', checked)}
            />
          </>
        )}
      </Stack>
      <RequireTwoStepDialog
        open={confirming}
        withoutTwoStep={withoutTwoStep}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          void save('require_two_factor', true).then((saved) => {
            if (saved) {
              toast.success('Two-step verification is now required', {
                description: withoutTwoStep?.length
                  ? 'Staff without it will be asked to set it up next time they sign in.'
                  : undefined,
              });
            }
          });
        }}
      />
    </>
  );
}

/** Settings > Security: how staff sign in. Owner and Administrators only, on servers with authenticator apps. */
const SecuritySettings: React.FC<{ keywords: string[] }> = ({ keywords }) => {
  const { currentUser } = useGlobalData();
  const available = useStaffTwoFactorAvailable();

  if (!available || !hasAdminAccess(currentUser)) {
    return null;
  }

  return (
    <TopLevelGroup
      description="How staff sign in to Ghost."
      keywords={keywords}
      navid="security"
      testId="security"
      title="Security"
      hideEditButton
    >
      <TwoStepPolicy />
    </TopLevelGroup>
  );
};

export default withErrorBoundary(SecuritySettings, 'Security');
