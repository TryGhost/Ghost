import IframeBuffering from '@/settings/utils/iframe-buffering';
import { type AnnouncementBarSettings, getPreviewData } from './preview-data';
import React, { useCallback, useMemo } from 'react';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import IsolatedAnnouncementBarPreview from './isolated-announcement-bar-preview';

const LegacyAnnouncementBarPreview: React.FC<AnnouncementBarSettings> = ({
  announcementBackgroundColor,
  announcementContent,
  url,
  visibility,
}) => {
  // Avoid re-rendering iframe if an equivalent array is initialised each render
  const visibilityMemo = useMemo(() => visibility, [visibility?.join(',')]);

  const injectContentIntoIframe = useCallback(
    (iframe: HTMLIFrameElement) => {
      if (!url) {
        return;
      }

      const previewUrl = new URL(url);
      previewUrl.searchParams.set('admin_toolbar', '0');

      // eslint-disable-next-line no-restricted-syntax -- posts preview data to the site front-end, not the Admin API
      fetch(previewUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'text/html;charset=utf-8',
          'x-ghost-preview': getPreviewData(
            announcementBackgroundColor,
            announcementContent,
            visibilityMemo,
          ),
          Accept: 'text/html',
        },
        mode: 'cors',
        credentials: 'include',
      })
        .then((response) => response.text())
        .then((data) => {
          // inject extra CSS to disable navigation and prevent clicks
          const injectedCss = `html { pointer-events: none; }`;

          const domParser = new DOMParser();
          const htmlDoc = domParser.parseFromString(data, 'text/html');

          const stylesheet = htmlDoc.querySelector('style') as HTMLStyleElement;
          const originalCSS = stylesheet.innerHTML;
          stylesheet.innerHTML = `${originalCSS}\n\n${injectedCss}`;

          // replace the iframe contents with the doctored preview html
          const doctype = htmlDoc.doctype
            ? new XMLSerializer().serializeToString(htmlDoc.doctype)
            : '';
          const finalDoc = doctype + htmlDoc.documentElement.outerHTML;

          // Send the data to the iframe's window using postMessage
          // Inject the received content into the iframe
          iframe.contentDocument?.open();
          iframe.contentDocument?.write(finalDoc);
          iframe.contentDocument?.close();
        })
        .catch(() => {
          // handle error in fetching data
        });
    },
    [announcementBackgroundColor, announcementContent, url, visibilityMemo],
  );

  return (
    <IframeBuffering
      addDelay={true}
      className="absolute -top-px -left-px size-[calc(110%_+_3px)] origin-top-left scale-[.90909] bg-white max-[1600px]:size-[calc(130%_+_3px)] max-[1600px]:scale-[.76923]"
      generateContent={injectContentIntoIframe}
      height="100%"
      parentClassName="relative h-full w-full overflow-hidden"
      testId="announcement-bar-preview-iframe"
      width="100%"
    />
  );
};

/**
 * With the `isolatedPreviews` flag, the preview renders the theme through the preview renderer, in
 * a sandboxed frame. The implementation above is the one it replaces, until the flag is removed.
 */
const AnnouncementBarPreview: React.FC<AnnouncementBarSettings> = (props) =>
  useFeatureFlag('isolatedPreviews') ? (
    <IsolatedAnnouncementBarPreview {...props} />
  ) : (
    <LegacyAnnouncementBarPreview {...props} />
  );

export default AnnouncementBarPreview;
