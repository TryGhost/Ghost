import PreviewFrame from '@/shared/preview-frame/preview-frame';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { LoadingIndicator } from '@tryghost/shade/components';
import { cn } from '@tryghost/shade/utils';
import { getHomepageUrl, useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import type { EmailPreviewFrameState } from './use-email-preview';

interface EmailPreviewFrameProps {
  previewState: EmailPreviewFrameState;
}

const IsolatedEmailPreviewFrame: React.FC<EmailPreviewFrameProps> = ({ previewState }) => {
  const { data: siteData } = useBrowseSite();
  const siteUrl = siteData ? getHomepageUrl(siteData.site) : null;
  const [previewHeight, setPreviewHeight] = useState<number | null>(null);
  const [isPreviewReady, setIsPreviewReady] = useState(false);
  const isPreviewReadyRef = useRef(false);
  const previewRevealFrameRef = useRef<number | null>(null);

  function cancelReveal() {
    if (previewRevealFrameRef.current !== null) {
      window.cancelAnimationFrame(previewRevealFrameRef.current);
      previewRevealFrameRef.current = null;
    }
  }

  const previewHtml = previewState.status === 'success' ? previewState.html : '';

  // A new email, or a new status, starts over: hidden until it's measured
  const [shown, setShown] = useState({ html: previewHtml, status: previewState.status });
  if (shown.html !== previewHtml || shown.status !== previewState.status) {
    setShown({ html: previewHtml, status: previewState.status });
    setIsPreviewReady(false);
    setPreviewHeight(null);
  }

  // Before the new frame can report its height
  useLayoutEffect(() => {
    cancelReveal();
    isPreviewReadyRef.current = false;

    return () => {
      cancelReveal();
    };
  }, [previewHtml, previewState.status]);

  function handlePreviewHeight(nextHeight: number) {
    setPreviewHeight(nextHeight);

    if (!isPreviewReadyRef.current && previewRevealFrameRef.current === null) {
      previewRevealFrameRef.current = window.requestAnimationFrame(() => {
        previewRevealFrameRef.current = window.requestAnimationFrame(() => {
          previewRevealFrameRef.current = null;
          isPreviewReadyRef.current = true;
          setIsPreviewReady(true);
        });
      });
    }
  }

  // The frame's error shows in the email's place
  function handlePreviewFail() {
    cancelReveal();
    isPreviewReadyRef.current = true;
    setIsPreviewReady(true);
  }

  const showPreviewLoading =
    previewState.status === 'loading' || (previewState.status === 'success' && !isPreviewReady);

  return (
    <div className="relative w-full" data-testid="email-preview">
      {showPreviewLoading && (
        <div
          className="flex min-h-full items-start justify-center pt-24"
          data-testid="email-preview-loading"
          style={previewHeight ? { height: `${previewHeight}px` } : undefined}
        >
          <LoadingIndicator size="md" />
        </div>
      )}
      {previewState.status === 'success' && siteUrl && (
        <div
          aria-hidden={!isPreviewReady}
          className={cn(
            'w-full',
            !isPreviewReady && 'pointer-events-none absolute top-0 left-0 opacity-0',
          )}
          data-sentry-block="true"
          style={{ height: previewHeight ? `${previewHeight}px` : '600px' }}
        >
          {/* Keep the iframe hidden until it has been measured to avoid a visible resize jump. */}
          <PreviewFrame
            key={previewState.html}
            className="block size-full rounded bg-white"
            document={{ html: previewState.html, pageUrl: siteUrl }}
            interactive={true}
            linksInNewTab={true}
            siteUrl={siteUrl}
            title="Email preview"
            visible={isPreviewReady}
            withoutScripts={true}
            onFail={handlePreviewFail}
            onHeight={handlePreviewHeight}
          />
        </div>
      )}
      {(previewState.status === 'error' || previewState.status === 'invalid') && (
        <div
          className="flex h-full items-center justify-center px-4"
          data-testid="email-preview-error"
        >
          <span className="text-sm text-destructive">{previewState.message}</span>
        </div>
      )}
    </div>
  );
};

export default IsolatedEmailPreviewFrame;
