import IframeBuffering from '@/shared/preview-frame/iframe-buffering';
import React, { useMemo } from 'react';
import { type EmbedSignupPreviewProps, getEmbedSignupDocument } from './embed-signup-document';
import { getEmbedPreviewLayoutMarker } from '@/settings/utils/generate-embed-code';
import { getHomepageUrl } from '@tryghost/admin-x-framework/api/site';
import type { PreviewDocument } from '@/shared/preview-frame/preview-frame';
import { useGlobalData } from '@/settings/providers/global-data-context';

const IsolatedEmbedSignupPreview: React.FC<EmbedSignupPreviewProps> = ({
  backgroundColor,
  html,
  style,
}) => {
  const { siteData } = useGlobalData();
  const siteUrl = getHomepageUrl(siteData);
  // Layout state updates before its generated markup, so the preview waits until they match
  const hasMatchingLayout = html.includes(getEmbedPreviewLayoutMarker(style));
  const content = useMemo<PreviewDocument | null>(
    () =>
      hasMatchingLayout
        ? { html: getEmbedSignupDocument(backgroundColor, html, { inert: true }), pageUrl: siteUrl }
        : null,
    [backgroundColor, hasMatchingLayout, html, siteUrl],
  );

  return (
    <IframeBuffering
      className="absolute size-full overflow-hidden transition-opacity duration-500"
      content={content}
      parentClassName="relative h-full min-h-[400px] w-full"
      siteUrl={siteUrl}
      tabIndex={-1}
    />
  );
};

export default IsolatedEmbedSignupPreview;
