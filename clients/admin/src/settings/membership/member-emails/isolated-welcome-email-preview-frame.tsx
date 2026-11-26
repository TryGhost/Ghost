import InertFrame from '@/shared/preview-frame/inert-frame';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { FieldError, LoadingIndicator } from '@tryghost/shade/components';
import { cn } from '@tryghost/shade/utils';
import type { WelcomeEmailPreviewFrameState } from './use-welcome-email-preview';

interface WelcomeEmailPreviewFrameProps {
  previewState: WelcomeEmailPreviewFrameState;
}

const IsolatedWelcomeEmailPreviewFrame: React.FC<WelcomeEmailPreviewFrameProps> = ({
  previewState,
}) => {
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

  // The frame reports its document's height, since Admin can't read into it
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

  const showPreviewLoading =
    previewState.status === 'loading' || (previewState.status === 'success' && !isPreviewReady);

  return (
    <div className="relative w-full" data-testid="welcome-email-preview">
      {showPreviewLoading && (
        <div
          className="flex min-h-full items-start justify-center pt-24"
          data-testid="welcome-email-preview-loading"
          style={previewHeight ? { height: `${previewHeight}px` } : undefined}
        >
          <div className="flex h-64 items-center justify-center">
            <LoadingIndicator size="lg" />
          </div>
        </div>
      )}
      {previewState.status === 'success' && (
        <div
          aria-hidden={!isPreviewReady}
          className={cn(
            'w-full',
            !isPreviewReady && 'pointer-events-none absolute top-0 left-0 opacity-0',
          )}
        >
          {/* Keep the iframe hidden until it has been measured to avoid a visible resize jump. */}
          <InertFrame
            key={previewState.html}
            className="w-full rounded bg-white"
            data-testid="welcome-email-preview-iframe"
            html={previewState.html}
            style={{ height: previewHeight ? `${previewHeight}px` : '600px' }}
            title="Welcome email preview"
            onHeight={handlePreviewHeight}
          />
        </div>
      )}
      {(previewState.status === 'error' || previewState.status === 'invalid') && (
        <div
          className="flex h-full items-center justify-center px-4"
          data-testid="welcome-email-preview-error"
        >
          <FieldError>{previewState.message}</FieldError>
        </div>
      )}
    </div>
  );
};

export default IsolatedWelcomeEmailPreviewFrame;
