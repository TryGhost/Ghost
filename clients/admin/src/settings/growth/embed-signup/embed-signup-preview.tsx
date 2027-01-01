import IframeBuffering from '@/settings/utils/iframe-buffering';
import React, { useCallback, useRef } from 'react';
import { type EmbedSignupPreviewProps, getEmbedSignupDocument } from './embed-signup-document';
import { getEmbedPreviewLayoutMarker } from '@/settings/utils/generate-embed-code';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import IsolatedEmbedSignupPreview from './isolated-embed-signup-preview';

export const LegacyEmbedSignupPreview: React.FC<EmbedSignupPreviewProps> = ({
  backgroundColor,
  html,
  style,
}) => {
  const backgroundColorRef = useRef(backgroundColor);
  const htmlRef = useRef(html);
  const hasMatchingLayout = html.includes(getEmbedPreviewLayoutMarker(style));
  backgroundColorRef.current = backgroundColor;
  htmlRef.current = html;

  const generateContentForEmbed = useCallback(
    (iframe: HTMLIFrameElement) => {
      if (!hasMatchingLayout) {
        return;
      }

      const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!iframeDoc) {
        return;
      }

      iframe.dataset.previewLayout = style;

      const docString = getEmbedSignupDocument(backgroundColorRef.current, htmlRef.current, {
        inert: false,
      });

      iframeDoc.open();
      iframeDoc.write(docString);
      iframeDoc.close();
      // Layout state updates before its generated markup. Wait until they match
      // so the buffer never builds a Minimal form inside the Branded container.
      // Subsequent option changes can safely update the mounted form in place.
    },
    [hasMatchingLayout, style],
  );

  const updateContentForEmbed = useCallback(
    (iframe: HTMLIFrameElement) => {
      // Structural layout changes are handled by the buffered generator. Do
      // not apply their attributes to the still-visible previous layout.
      if (iframe.dataset.previewLayout !== style) {
        return;
      }

      const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!iframeDoc) {
        return;
      }

      [iframeDoc.documentElement, iframeDoc.body].forEach((element) => {
        element.style.backgroundColor = backgroundColor;
        element.style.transition = 'background-color 200ms ease';
      });

      const sourceDoc = new DOMParser().parseFromString(html, 'text/html');
      const sourceScript = sourceDoc.querySelector('script');
      const targetScript = iframeDoc.querySelector('script');
      if (!sourceScript || !targetScript) {
        return;
      }

      // Signup form observes data attribute mutations, so preview options can
      // update without remounting the form or fading the entire iframe.
      const nextAttributes = new Map(
        Array.from(sourceScript.attributes)
          .filter((attribute) => attribute.name.startsWith('data-'))
          .map((attribute) => [attribute.name, attribute.value]),
      );

      Array.from(targetScript.attributes)
        .filter(
          (attribute) => attribute.name.startsWith('data-') && !nextAttributes.has(attribute.name),
        )
        .forEach((attribute) => targetScript.removeAttribute(attribute.name));

      nextAttributes.forEach((value, name) => {
        if (targetScript.getAttribute(name) !== value) {
          targetScript.setAttribute(name, value);
        }
      });
    },
    [backgroundColor, html, style],
  );

  return (
    <IframeBuffering
      className="absolute size-full overflow-hidden transition-opacity duration-500"
      generateContent={generateContentForEmbed}
      height="100%"
      parentClassName="relative h-full min-h-[400px] w-full"
      updateContent={updateContentForEmbed}
      width="100%"
    />
  );
};

/**
 * With the `isolatedPreviews` flag, the preview renders the form through the preview renderer, in a
 * sandboxed frame. The implementation above is the one it replaces, until the flag is removed.
 */
const EmbedSignupPreview: React.FC<EmbedSignupPreviewProps> = (props) =>
  useFeatureFlag('isolatedPreviews') ? (
    <IsolatedEmbedSignupPreview {...props} />
  ) : (
    <LegacyEmbedSignupPreview {...props} />
  );

export default EmbedSignupPreview;
