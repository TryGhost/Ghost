import FakeLogo from '@/settings/assets/images/portal-splash-default-logo.png';
import React from 'react';
import TopLevelGroup from '@/settings/components/top-level-group';
import UserAddIcon from '@/settings/assets/images/portal-splash-user-add.png';
import { Banner, Button, Link } from '@tryghost/shade/components';
import { getSettingValues } from '@tryghost/admin-x-framework/api/settings';
import { loadCustomFonts } from '@/settings/load-custom-fonts';
import { useGlobalData } from '@/settings/providers/global-data-context';
import { useSettingsNavigation } from '@/settings/hooks/use-settings-navigation';
import { withErrorBoundary } from '@/settings/components/with-error-boundary';

loadCustomFonts();

const SignupOptionImage: React.FC<{ color: string; title: string; price: string }> = ({
  title,
  color,
  price,
}) => {
  return (
    <div className="rounded-lg bg-gray-100/70 px-3 pt-1.5 pb-3">
      <div
        className="font-space-grotesk text-[1.5rem] font-bold"
        style={{
          color: color,
        }}
      >
        {title}
      </div>
      <div className="-mt-1 font-space-grotesk text-[1.7rem] font-bold">{price}</div>
      <div className="mt-5 flex flex-col gap-1.5">
        <div className="h-1.5 w-[100%] bg-gray-300/60"></div>
        <div className="h-1.5 w-[70%] bg-gray-300/60"></div>
        <div className="h-1.5 w-[90%] bg-gray-300/60"></div>
      </div>
    </div>
  );
};

const Portal: React.FC<{ keywords: string[] }> = ({ keywords }) => {
  const { updateRoute } = useSettingsNavigation();
  const { settings } = useGlobalData();
  const [accentColor, icon, membersSignupAccess] = getSettingValues<string>(settings, [
    'accent_color',
    'icon',
    'members_signup_access',
  ]);

  const openPreviewModal = () => {
    updateRoute('portal/edit');
  };

  const color = accentColor || '#F6414E';
  const isDisabled = membersSignupAccess === 'none';

  return (
    <TopLevelGroup
      customButtons={
        <Button
          className="mt-[-5px]"
          disabled={isDisabled}
          size="sm"
          type="button"
          variant="ghost"
          onClick={openPreviewModal}
        >
          Customize
        </Button>
      }
      description="Customize members modal signup flow"
      keywords={keywords}
      navid="portal"
      testId="portal"
      title="Signup portal"
      onOpen={openPreviewModal}
    >
      {isDisabled && (
        <Banner size="sm" variant="default">
          Your{' '}
          <Link asChild>
            <button
              type="button"
              onClick={() => {
                updateRoute('members');
              }}
            >
              Subscription access
            </button>
          </Link>{' '}
          is set to &lsquo;Nobody&rsquo;, which disables the signup portal and member sign-ins.
          Change to &lsquo;Invite-only&rsquo; or another option to customize Portal.
        </Banner>
      )}
      <div className="relative isolate -mx-5 -mb-5 hidden flex-col items-center justify-end overflow-hidden rounded-b-card bg-gray-50 px-5 pt-6 text-black sm:visible! sm:flex! md:-mx-7 md:-mb-7">
        <div
          className="absolute right-6 bottom-6 flex size-12 items-center justify-center rounded-full text-white shadow-lg"
          style={{
            backgroundColor: color,
          }}
        >
          <img className="size-6" src={UserAddIcon} />
        </div>
        <div className="grid w-full max-w-[440px] grid-cols-3 gap-5 rounded-t-xl bg-white px-9 py-6 shadow-xl">
          <div className="col-span-3 mb-1 flex flex-col items-center justify-center">
            {icon ? (
              <div
                className="size-6 rounded-sm bg-cover bg-center"
                style={{
                  backgroundImage: `url(${icon})`,
                }}
              />
            ) : (
              // <img className='size-5' src={icon} />
              <div
                className="flex aspect-square items-center justify-center overflow-hidden rounded-full p-1 text-white"
                style={{
                  backgroundColor: color,
                }}
              >
                <img className="h-auto w-5" src={FakeLogo} />
              </div>
            )}
            <div className="mt-1.5 font-space-grotesk text-lg font-bold">Sign up</div>
            <div className="mt-1.5 flex h-6 w-1/2 items-center rounded border border-gray-200 p-2 text-sm text-gray-700">
              jamie@example.com
            </div>
          </div>
          <SignupOptionImage color={color} price="$0" title="Free" />
          <SignupOptionImage color={color} price="$5" title="Silver" />
          <SignupOptionImage color={color} price="$10" title="Gold" />
        </div>
      </div>
    </TopLevelGroup>
  );
};

export default withErrorBoundary(Portal, 'Portal settings');
