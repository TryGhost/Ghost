import { createQuery } from '../utils/api/hooks';
import { Config, hasSendingDomain, isManagedEmail, sendingDomain } from './config';

// Types

/**
 * How staff sign in. Missing on servers older than the Better Auth client,
 * which only serve the Ghost client.
 */
export type SiteAuth = {
  engine: 'legacy' | 'better-auth';
  client: 'ghost' | 'better-auth';
  /** Missing on servers older than authenticator apps */
  methods?: {
    /** Authenticator apps are on: sign-in may ask for an app code */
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
  /** Only on the Admin API's `/site/` */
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
