import { Banner } from '@tryghost/shade/components';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { useBrowseSettings } from '@tryghost/admin-x-framework/api/settings';
import { readEmailVerificationHold } from '@/shared/email-verification-hold';

const AUTOMATION_EMAIL_VERIFICATION_MESSAGE =
  'Email sending is temporarily disabled because your account is currently in review. Automation emails will be queued and sent once the review is complete. You should have an email about this from us already, but you can also reach us any time at support@ghost.org.';

const EmailVerificationBanner = () => {
  const { data: settingsData } = useBrowseSettings();
  const { data: configData } = useBrowseConfig();
  const hold = readEmailVerificationHold(settingsData?.settings, configData?.config);

  if (!hold.required) {
    return null;
  }

  return (
    <Banner dismissible={false} role="status" variant="warning">
      {hold.automationMessage || AUTOMATION_EMAIL_VERIFICATION_MESSAGE}
    </Banner>
  );
};

export default EmailVerificationBanner;
