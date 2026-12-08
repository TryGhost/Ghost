import { PRIVATE_SITE_GRANT_HEADER } from '@tryghost/admin-x-framework/api/private-site-grants';
import type { SiteAccess } from '@/shared/site-access';

// Fetches a site front-end page rendered with the given `x-ghost-preview` data.
// This targets the front-end, not the Admin API, so it stays a plain fetch.
export function fetchFrontendPreview(
  url: string,
  previewData: string,
  access: SiteAccess,
): Promise<string> {
  // Suppress the admin toolbar in previews
  const previewUrl = new URL(url);
  previewUrl.searchParams.set('admin_toolbar', '0');

  const headers: Record<string, string> = {
    'Content-Type': 'text/html;charset=utf-8',
    'x-ghost-preview': previewData,
    Accept: 'text/html',
  };
  if (access.kind === 'grant') {
    headers[PRIVATE_SITE_GRANT_HEADER] = access.grant;
  }

  // eslint-disable-next-line no-restricted-syntax -- targets the site front-end, not the Admin API
  return fetch(previewUrl.toString(), {
    method: 'POST',
    headers,
    mode: 'cors',
    credentials: access.kind === 'session' ? 'include' : 'omit',
  }).then((response) => response.text());
}
