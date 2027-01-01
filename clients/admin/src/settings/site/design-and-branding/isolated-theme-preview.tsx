import IframeBuffering from '@/shared/preview-frame/iframe-buffering';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@tryghost/shade/utils';
import { type ThemePreviewProps, getPreviewData } from './preview-data';
import { getHomepageUrl } from '@tryghost/admin-x-framework/api/site';
import type { PreviewDocument } from '@/shared/preview-frame/preview-frame';
import { fetchFrontendPreview } from '@/settings/utils/fetch-frontend-preview';
import { useGlobalData } from '@/settings/providers/global-data-context';
import { useSiteAccess } from '@/shared/site-access';

const IsolatedThemePreview: React.FC<ThemePreviewProps> = ({
  settings,
  url,
  isVisible = true,
  scaled = true,
  onNavigate,
}) => {
  const { siteData } = useGlobalData();
  const getSiteAccess = useSiteAccess();
  const previewData = getPreviewData({ ...settings });
  const browsable = Boolean(onNavigate);
  // A request that fails after a newer render reports to the latest callback
  const onNavigateRef = useRef(onNavigate);
  useLayoutEffect(() => {
    onNavigateRef.current = onNavigate;
  });
  const [content, setContent] = useState<PreviewDocument | null>(null);
  // Only the latest request shows: an earlier one (e.g. for the page it
  // navigated away from, or older settings) can answer after it
  const latestRequest = useRef(0);
  // The page on screen, which a link that fails to load goes back to
  const shownUrl = useRef<string | null>(null);
  // Going back to the page on screen needs nothing fetched while it's the newest content: it's
  // still there, where it was. The page and settings it went back to.
  const returningTo = useRef<string | null>(null);
  // The page and settings of the newest content
  const contentFor = useRef<string | null>(null);

  useEffect(() => {
    if (!url || !previewData) {
      return;
    }
    const key = `${url}\n${previewData}`;
    if (returningTo.current === key) {
      returningTo.current = null;
      return;
    }
    returningTo.current = null;

    latestRequest.current += 1;
    const request = latestRequest.current;

    getSiteAccess()
      .then((access) => fetchFrontendPreview(url, previewData, access))
      .then((html) => {
        if (request === latestRequest.current) {
          contentFor.current = key;
          setContent({ html, pageUrl: url });
        }
      })
      .catch(() => {
        // The preview keeps the last page it showed. A link that failed goes back to it, so the
        // page Customize hands back after saving is the one on screen.
        if (request === latestRequest.current && shownUrl.current && shownUrl.current !== url) {
          // Another page, or newer settings, may still be on the way, which fetching it again
          // overtakes
          const shownKey = `${shownUrl.current}\n${previewData}`;
          if (contentFor.current === shownKey) {
            returningTo.current = shownKey;
          }
          onNavigateRef.current?.(shownUrl.current);
        }
      });
  }, [getSiteAccess, previewData, url]);

  return (
    <IframeBuffering
      addDelay={false}
      className={cn(
        'absolute bg-white',
        scaled
          ? '-top-px -left-px size-[calc(110%_+_3px)] origin-top-left scale-[.90909] max-[1600px]:size-[calc(130%_+_3px)] max-[1600px]:scale-[.76923]'
          : 'inset-0 size-full',
      )}
      content={content}
      interactive={browsable}
      parentClassName={`absolute inset-0 overflow-hidden ${isVisible ? 'z-10 opacity-100' : 'z-0 opacity-0 pointer-events-none'}`}
      resetsScrollOnNewPage={browsable}
      siteUrl={getHomepageUrl(siteData)}
      testId="theme-preview"
      visible={isVisible}
      onNavigate={onNavigate}
      onShow={(shown) => {
        shownUrl.current = shown.pageUrl;
      }}
    />
  );
};

export default IsolatedThemePreview;
