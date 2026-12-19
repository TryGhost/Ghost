import { useCallback, useEffect, useState } from 'react';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { useIsPrivateSite, useSiteAccess } from './site-access';

/**
 * The address that opens `pageUrl` on a private site with a grant. The site's /private/ page
 * starts the site's session and redirects to the page's path and query, given as `r` relative to
 * the site, and the page's hash stays on the end.
 */
export function privateSiteUrl(siteUrl: string, pageUrl: string, grant: string): string {
  const site = new URL(siteUrl.replace(/\/?$/, '/'));
  const page = new URL(pageUrl);
  if (page.origin !== site.origin) {
    return pageUrl;
  }
  let path = page.pathname;
  if (`${path}/` === site.pathname) {
    path = '/';
  } else if (path.startsWith(site.pathname)) {
    path = `/${path.slice(site.pathname.length)}`;
  }

  const url = new URL('private/', site);
  url.searchParams.set('grant', grant);
  url.searchParams.set('r', `${path}${page.search}`);
  return `${url.href}${page.hash}`;
}

/**
 * The address for a frame that shows `pageUrl` on the site, with the `onLoad` the frame calls.
 * Without the `isolatedPreviews` flag, the frame takes the page at its own address. With it, on
 * a private site the frame's first page goes through /private/ with a grant, and the address is
 * undefined until the grant arrives. Once that page has loaded, the site's session is set, so
 * later pages in the same frame use their own address. A caller that replaces its frame passes a
 * new `frameKey` with it: the new frame then loads the page at its own address too, or, when the
 * old one never loaded, through /private/ with a new grant.
 */
export function useSiteFrameUrl(
  pageUrl: string | undefined,
  frameKey?: string,
): {
  src: string | undefined;
  onLoad: () => void;
} {
  const { data: siteData } = useBrowseSite();
  const siteUrl = siteData?.site.url;
  const isPrivate = useIsPrivateSite();
  const { data: configData } = useBrowseConfig({ refetchOnMount: false });
  const isolatedPreviews = useFeatureFlag('isolatedPreviews');
  const getSiteAccess = useSiteAccess();
  // Undefined until known, so a frame isn't given one address and then another. Labs flags are
  // read from config.
  let withGrant: boolean | undefined;
  if (isPrivate === false || (configData && !isolatedPreviews)) {
    withGrant = false;
  } else if (isPrivate === true && configData) {
    withGrant = true;
  }
  // `open` once the frame needs nothing more to show the site's pages at their own address
  const [frame, setFrame] = useState<{
    pageUrl: string;
    src: string;
    open: boolean;
    frameKey?: string;
  }>();
  const framedPage = frame?.pageUrl;
  const open = frame?.open ?? false;

  // An open frame, or a new frame after it, takes each new page at its own address
  if (open && pageUrl && (framedPage !== pageUrl || frame?.frameKey !== frameKey)) {
    setFrame({ pageUrl, src: pageUrl, open, frameKey });
  } else if (frame && !open && frame.frameKey !== frameKey) {
    setFrame(undefined);
  }

  useEffect(() => {
    if (!pageUrl || !siteUrl || !withGrant || open || framedPage === pageUrl) {
      return;
    }
    let current = true;
    void getSiteAccess().then((access) => {
      if (!current) {
        return;
      }
      setFrame(
        access.kind === 'grant'
          ? {
              pageUrl,
              src: privateSiteUrl(siteUrl, pageUrl, access.grant),
              open: false,
              frameKey,
            }
          : { pageUrl, src: pageUrl, open: true, frameKey },
      );
    });
    return () => {
      current = false;
    };
  }, [frameKey, framedPage, getSiteAccess, open, pageUrl, siteUrl, withGrant]);

  const onLoad = useCallback(() => {
    setFrame((current) => (current && !current.open ? { ...current, open: true } : current));
  }, []);

  // The address a frame was given stays until it has a new one: giving it the page's own
  // address after the redirect would load the page again
  let src: string | undefined;
  if (pageUrl && withGrant === false) {
    src = pageUrl;
  } else if (pageUrl && withGrant) {
    src = frame?.src;
  }

  return { src, onLoad };
}
