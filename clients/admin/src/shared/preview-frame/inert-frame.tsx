import React, { useLayoutEffect, useMemo, useRef } from 'react';
import {
  INERT_FRAME_SANDBOX,
  MEASURING_FRAME_SANDBOX,
  documentHeight,
  prepareInertDocument,
} from './inert-document';

// The height reported when the email can't be measured, and how long measuring may take from
// when the email is shown, whether or not it has finished loading. Emails are laid out at least
// this tall, so the measuring frame has the same viewport as one shown at the least height.
const FALLBACK_HEIGHT = 600;
const MEASURE_TIMEOUT = 3000;
// Heights beyond this are clamped
const MAX_HEIGHT = 100_000;
// How long to look for the measuring frame's document before giving up on it
const MAX_ATTACH_FRAMES = 300;

type InertFrameProps = Omit<React.IframeHTMLAttributes<HTMLIFrameElement>, 'sandbox' | 'srcDoc'> & {
  html: string;
  /** Called with the email's height whenever it changes. */
  onHeight?: (height: number) => void;
  'data-testid'?: string;
  'data-sentry-block'?: string;
};

/**
 * An email, shown as an email client would: no script runs in it, and it has an opaque origin.
 * Its height comes from a hidden twin that lays out the same email where Admin can measure it.
 */
const InertFrame: React.FC<InertFrameProps> = ({ html, onHeight, ...props }) => {
  const measuringRef = useRef<HTMLIFrameElement>(null);
  const onHeightRef = useRef(onHeight);
  const srcDoc = useMemo(() => prepareInertDocument(html), [html]);

  // Ahead of measuring below, which reports to the latest callback
  useLayoutEffect(() => {
    onHeightRef.current = onHeight;
  });

  useLayoutEffect(() => {
    let measured = false;
    let last = 0;
    let attempts = 0;
    let frame = 0;
    let observer: ResizeObserver | undefined;

    const report = (height: number) => {
      if (height !== last) {
        last = height;
        onHeightRef.current?.(height);
      }
    };
    // Its document, once the email is in it: not the blank one a frame starts with, nor a page
    // the email might have taken it to
    const measuringDocument = () => {
      const doc = measuringRef.current?.contentDocument;
      return doc?.body && doc.URL === 'about:srcdoc' ? doc : null;
    };
    const measure = () => {
      const doc = measuringDocument();
      const height = doc ? documentHeight(doc) : 0;
      if (height > 0) {
        measured = true;
        report(Math.min(Math.ceil(height), MAX_HEIGHT));
      }
    };
    // Watches the measuring frame's current document, as soon as it has one
    const attach = () => {
      const doc = measuringDocument();
      if (!doc) {
        attempts += 1;
        if (attempts < MAX_ATTACH_FRAMES) {
          frame = window.requestAnimationFrame(attach);
        }
        return;
      }
      measure();
      observer?.disconnect();
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(measure);
        observer.observe(doc.documentElement);
        observer.observe(doc.body);
      }
    };
    frame = window.requestAnimationFrame(attach);
    const measuringFrame = measuringRef.current;
    // Once loaded, the frame has the new email's document, whose images have loaded too
    const handleLoad = () => {
      window.cancelAnimationFrame(frame);
      attach();
    };
    measuringFrame?.addEventListener('load', handleLoad);
    const fallback = window.setTimeout(() => {
      if (!measured) {
        report(FALLBACK_HEIGHT);
      }
    }, MEASURE_TIMEOUT);

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(fallback);
      measuringFrame?.removeEventListener('load', handleLoad);
      observer?.disconnect();
    };
  }, [srcDoc]);

  return (
    <div className="relative">
      <iframe
        {...props}
        referrerPolicy="no-referrer"
        sandbox={INERT_FRAME_SANDBOX}
        srcDoc={srcDoc}
      />
      <iframe
        ref={measuringRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute top-0 left-0 h-[600px] w-full border-0"
        data-sentry-block={props['data-sentry-block']}
        data-testid={props['data-testid'] ? `${props['data-testid']}-measure` : undefined}
        referrerPolicy="no-referrer"
        sandbox={MEASURING_FRAME_SANDBOX}
        srcDoc={srcDoc}
        tabIndex={-1}
        title=""
        // React 18 sets an unknown attribute as given; React 19 would need `inert` as a boolean
        {...{ inert: '' }}
      />
    </div>
  );
};

export default InertFrame;
