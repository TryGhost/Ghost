import { createQuery } from '../utils/api/hooks';
import { Config, hasSendingDomain, isManagedEmail, sendingDomain } from './config';

// Types

/**
 * How staff sign in, from servers that have the Better Auth client. Missing on
 * older servers, which only serve the Ghost client.
 */
export type SiteAuth = {
  engine: 'legacy' | 'better-auth';
  client: 'better-auth' | 'ghost';
  methods: {
    sso: { enabled: boolean; required: boolean; recovery: boolean };
    totp: boolean;
  };
};

export type SiteData = {
  title: string;
  description: string;
  logo: string;
  icon: string;
  cover_image: string;
  accent_color: string;
  url: string;
  locale: string;
  version: string;
  site_uuid: string;
  /** Present only when the server has client error reporting configured. */
  sentry_dsn?: string;
  sentry_env?: string;
  auth?: SiteAuth;
};

export interface SiteResponseType {
  site: SiteData;
}

// Requests

const dataType = 'SiteResponseType';

export const useBrowseSite = createQuery<SiteResponseType>({
  dataType,
  path: '/site/',
});

// Helpers

export function getHomepageUrl(siteData: SiteData): string {
  const url = new URL(siteData.url);
  const subdir = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;

  return `${url.origin}${subdir}`;
}

export function getEmailDomain(siteData: SiteData, config: Config): string {
  if (isManagedEmail(config) && hasSendingDomain(config)) {
    return sendingDomain(config) || '';
  }

  const domain = new URL(siteData.url).hostname || '';
  if (domain.startsWith('www.')) {
    return domain.replace(/^(www)\.(?=[^/]*\..{2,5})/, '');
  }
  return domain;
}

export function fullEmailAddress(value: 'noreply' | string, siteData: SiteData, config: Config) {
  const emailDomain = getEmailDomain(siteData, config);
  return value === 'noreply' ? `noreply@${emailDomain}` : value;
}
