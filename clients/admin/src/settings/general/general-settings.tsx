import React from 'react';

import Analytics from '@/settings/membership/analytics';
import PublicationLanguage from './publication-language';
import SEOMeta from './seo-meta';
import SearchableSection from '@/settings/components/searchable-section';
import SocialAccounts from './social-accounts';
import TimeZone from './time-zone';
import TitleAndDescription from './title-and-description';
import SecuritySettings from './security/security-settings';
import Users from './users';
import { searchKeywords, securitySearchKeywords } from './search-keywords';
import { useSettingsSectionVisibility } from '@/settings/hooks/use-section-visibility';

const GeneralSettings: React.FC = () => {
  const { security } = useSettingsSectionVisibility();
  // This section is going to be updated with merging Twitter and Facebook to the Metadata group,
  // that's why we're using a dedicated searchKeywords array for it.
  return (
    <SearchableSection
      keywords={[
        ...Object.values(searchKeywords).flat(),
        ...(security ? securitySearchKeywords : []),
      ]}
      title="General settings"
    >
      <TitleAndDescription keywords={searchKeywords.titleAndDescription} />
      <TimeZone keywords={searchKeywords.timeZone} />
      <PublicationLanguage keywords={searchKeywords.publicationLanguage} />
      <SecuritySettings keywords={securitySearchKeywords} />
      <Users keywords={searchKeywords.users} />
      <SEOMeta keywords={searchKeywords.metadata} />
      <SocialAccounts keywords={searchKeywords.socialAccounts} />
      <Analytics keywords={searchKeywords.analytics} />
    </SearchableSection>
  );
};

export default GeneralSettings;
