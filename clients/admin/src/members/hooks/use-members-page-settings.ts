import {
  checkStripeEnabled,
  getSettingValue,
  useBrowseSettings,
} from '@tryghost/admin-x-framework/api/settings';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { useIdlePreload } from '@/shared/use-idle-preload';
import { preloadMapAtlas } from '@/members/detail/map-atlas';
import { type MemberFilterSources, useMemberFilterSources } from './use-member-filter-sources';
import { shouldDelayMembersFilterHydration } from './use-members-filter-state';

export interface MembersPageSettings extends MemberFilterSources {
  emailAnalyticsEnabled: boolean;
  hasStripeEnabled: boolean;
  membershipsEnabled: boolean;
  timezone: string;
}

export function useMembersPageSettings(filter: string | undefined): MembersPageSettings | null {
  // A member's page draws a map behind its header; fetching the atlas now means
  // it is usually there before the admin opens one.
  useIdlePreload(preloadMapAtlas, true);
  const { data: settingsData, isLoading: isSettingsLoading } = useBrowseSettings({});
  const { data: configData, isLoading: isConfigLoading } = useBrowseConfig();
  const hasResolvedSettings = Boolean(settingsData?.settings);

  const { newsletters, customFields } = useMemberFilterSources(filter);

  const shouldDelayHydration = shouldDelayMembersFilterHydration(filter, {
    hasResolvedSettings,
    isLoadingSettings: isSettingsLoading,
    newsletters,
    customFields,
  });

  if (
    isSettingsLoading ||
    isConfigLoading ||
    !settingsData?.settings ||
    !configData?.config ||
    shouldDelayHydration
  ) {
    return null;
  }

  const membersSignupAccess = getSettingValue<string>(
    settingsData.settings,
    'members_signup_access',
  );

  return {
    timezone: getSiteTimezone(settingsData.settings),
    membershipsEnabled: membersSignupAccess !== 'none',
    emailAnalyticsEnabled: configData.config.emailAnalytics === true,
    hasStripeEnabled: checkStripeEnabled(settingsData.settings, configData.config),
    newsletters,
    customFields,
  };
}
