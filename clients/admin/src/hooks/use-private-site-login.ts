import { useEffect, useRef } from 'react';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { getSettingValue, useBrowseSettings } from '@tryghost/admin-x-framework/api/settings';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { useSiteAccess } from '@/shared/site-access';

/**
 * Signs staff into a password-protected site's frontend once per page load, where Admin opens the
 * site's pages with the site's session: the previews without the `isolatedPreviews` flag, which
 * fetch pages with cookies, and a Ghost version that gives no grants.
 */
export function usePrivateSiteLogin() {
  const { data: settingsData } = useBrowseSettings();
  const { data: siteData } = useBrowseSite();
  // Labs flags are read from config, so the flag is known once config has loaded
  const { data: configData } = useBrowseConfig();
  const isolatedPreviews = useFeatureFlag('isolatedPreviews');
  const getSiteAccess = useSiteAccess();
  const settings = settingsData?.settings;
  const siteUrl = siteData?.site.url;
  const attempted = useRef(false);

  useEffect(() => {
    if (attempted.current || !settings || !siteUrl || !configData) {
      return;
    }
    attempted.current = true;

    const password = getSettingValue<string>(settings, 'password');
    if (getSettingValue<boolean>(settings, 'is_private') !== true || !password) {
      return;
    }

    const signIn = () => {
      const loginUrl = new URL('private/?r=%2F', siteUrl.replace(/\/?$/, '/'));
      // eslint-disable-next-line no-restricted-syntax -- signs into the site front-end, not the Admin API
      fetch(loginUrl, {
        method: 'POST',
        mode: 'cors',
        redirect: 'manual',
        credentials: 'include',
        body: new URLSearchParams({ password }),
      }).catch(() => {
        // Cross-origin frontends reject the response even when the cookie was set,
        // and a blocked cookie only leaves the frontend showing its password page.
      });
    };

    if (!isolatedPreviews) {
      signIn();
      return;
    }
    void getSiteAccess().then((access) => {
      if (access.kind === 'session') {
        signIn();
      }
    });
  }, [configData, getSiteAccess, isolatedPreviews, settings, siteUrl]);
}
