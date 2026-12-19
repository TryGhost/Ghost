import IframeBuffering from '@/shared/preview-frame/iframe-buffering';
import { type AnnouncementBarSettings, getPreviewData } from './preview-data';
import React, { useEffect, useRef, useState } from 'react';
import { getHomepageUrl } from '@tryghost/admin-x-framework/api/site';
import type { PreviewDocument } from '@/shared/preview-frame/preview-frame';
import { fetchFrontendPreview } from '@/settings/utils/fetch-frontend-preview';
import { useGlobalData } from '@/settings/providers/global-data-context';
import { useSiteAccess } from '@/shared/site-access';

const IsolatedAnnouncementBarPreview: React.FC<AnnouncementBarSettings> = ({
  announcementBackgroundColor,
  announcementContent,
  url,
  visibility,
}) => {
  const { siteData } = useGlobalData();
  const getSiteAccess = useSiteAccess();
  const [content, setContent] = useState<PreviewDocument | null>(null);
  const latestRequest = useRef(0);
  // Avoid re-rendering iframe if an equivalent array is initialised each render
  const visibilityKey = visibility?.join(',') ?? '';

  useEffect(() => {
    if (!url) {
      return;
    }

    latestRequest.current += 1;
    const request = latestRequest.current;

    const previewData = getPreviewData(
      announcementBackgroundColor,
      announcementContent,
      visibilityKey ? visibilityKey.split(',') : undefined,
    );
    getSiteAccess()
      .then((access) => fetchFrontendPreview(url, previewData, access))
      .then((html) => {
        if (request === latestRequest.current) {
          setContent({ html, pageUrl: url });
        }
      })
      .catch(() => {
        // handle error in fetching data
      });
  }, [announcementBackgroundColor, announcementContent, getSiteAccess, url, visibilityKey]);

  return (
    <IframeBuffering
      addDelay={true}
      className="absolute -top-px -left-px size-[calc(110%_+_3px)] origin-top-left scale-[.90909] bg-white max-[1600px]:size-[calc(130%_+_3px)] max-[1600px]:scale-[.76923]"
      content={content}
      parentClassName="relative h-full w-full overflow-hidden"
      siteUrl={getHomepageUrl(siteData)}
      testId="announcement-bar-preview-iframe"
    />
  );
};

export default IsolatedAnnouncementBarPreview;
