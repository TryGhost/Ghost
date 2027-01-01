import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@tryghost/shade/utils';
import PreviewFrame, { type PreviewDocument, type PreviewFrameHandle } from './preview-frame';

type IframeBufferingProps = {
  /** The page to show next. The one on screen stays until it has loaded. */
  content: PreviewDocument | null;
  /** The site's address: links the preview asks to follow must stay under it. */
  siteUrl: string;
  /** Follows the site's links (see `onNavigate`) and takes the pointer. */
  interactive?: boolean;
  onNavigate?: (url: string) => void;
  /** Called with each page once it's the one on screen. */
  onShow?: (document: PreviewDocument) => void;
  className?: string;
  parentClassName?: string;
  testId?: string;
  /** -1 keeps the frames out of the keyboard's tab order. */
  tabIndex?: number;
  addDelay?: boolean;
  /**
   * Starts another page at the top, rather than where the one on screen was scrolled: for a
   * preview that follows links. New content for the page on screen keeps its place either way.
   */
  resetsScrollOnNewPage?: boolean;
  /** False when out of sight: nothing in either frame can then be focused, used or read out. */
  visible?: boolean;
};

type Slot = {
  id: number;
  document: PreviewDocument;
  scrollY: number;
  /** Another page than the one on screen when it was made, so it starts at the top. */
  resetsScroll: boolean;
};

// How long a page out of sight gets to load before newer content replaces it anyway
const LOAD_PATIENCE = 5000;

/**
 * Two preview frames, so a new page renders out of sight and replaces the old one only once it
 * has loaded, where the old one was scrolled to.
 */
const IframeBuffering: React.FC<IframeBufferingProps> = ({
  content,
  siteUrl,
  interactive = false,
  onNavigate,
  onShow,
  className,
  parentClassName,
  testId,
  tabIndex,
  addDelay = false,
  resetsScrollOnNewPage = false,
  visible = true,
}) => {
  const [slots, setSlots] = useState<[Slot | null, Slot | null]>([null, null]);
  const slotsRef = useRef(slots);
  const [visibleIndex, setVisibleIndex] = useState(0);
  const frames = [useRef<PreviewFrameHandle>(null), useRef<PreviewFrameHandle>(null)];
  const nextId = useRef(1);
  const scrollY = useRef(0);
  const visibleIndexRef = useRef(visibleIndex);
  // Timers and the frames' handlers read the latest render's slots and visible frame
  useLayoutEffect(() => {
    slotsRef.current = slots;
    visibleIndexRef.current = visibleIndex;
  }, [slots, visibleIndex]);
  // The page loading out of sight, one that has loaded and waits to be shown, and the newest
  // content waiting for either
  const loading = useRef<{ id: number; since: number } | null>(null);
  const awaitingShow = useRef<number | null>(null);
  const queued = useRef<PreviewDocument | null>(null);
  const queueTimer = useRef<number | undefined>(undefined);
  // Per frame, so one frame's load doesn't cancel the other's pending show
  const showTimers = useRef<[number | undefined, number | undefined]>([undefined, undefined]);

  useEffect(
    () => () => {
      window.clearTimeout(queueTimer.current);
      showTimers.current.forEach((timer) => window.clearTimeout(timer));
    },
    [],
  );

  const hiddenIndex = () => (visibleIndexRef.current === 0 ? 1 : 0);

  // Each new page renders in the frame that's out of sight
  const start = (document: PreviewDocument, index: number) => {
    window.clearTimeout(queueTimer.current);
    queued.current = null;
    const id = nextId.current;
    nextId.current += 1;
    const onScreen = slotsRef.current[visibleIndexRef.current];
    const resetsScroll = Boolean(
      resetsScrollOnNewPage && onScreen && onScreen.document.pageUrl !== document.pageUrl,
    );
    loading.current = { id, since: Date.now() };
    setSlots((current) => {
      const next: [Slot | null, Slot | null] = [...current];
      next[index] = { id, document, scrollY: resetsScroll ? 0 : scrollY.current, resetsScroll };
      return next;
    });
  };

  useEffect(() => {
    if (!content) {
      return;
    }

    // A page that has loaded waits only to be shown, so the newest content waits for it
    if (awaitingShow.current !== null) {
      queued.current = content;
      return;
    }
    // A page still loading out of sight isn't replaced, or a burst of changes (eg, typing) would
    // never let one finish. The newest content waits for it, for a while.
    const waiting = loading.current;
    if (waiting && Date.now() - waiting.since < LOAD_PATIENCE) {
      queued.current = content;
      window.clearTimeout(queueTimer.current);
      queueTimer.current = window.setTimeout(
        () => {
          if (queued.current) {
            start(queued.current, hiddenIndex());
          }
        },
        waiting.since + LOAD_PATIENCE - Date.now(),
      );
      return;
    }
    start(content, hiddenIndex());
  }, [content]);

  const handleLoad = (index: number, slot: Slot) => {
    // Loaded, so newer content no longer replaces it, even before it's shown
    if (loading.current?.id === slot.id) {
      loading.current = null;
      window.clearTimeout(queueTimer.current);
      awaitingShow.current = slot.id;
    }
    const show = () => {
      if (awaitingShow.current === slot.id) {
        awaitingShow.current = null;
      }
      // A newer page may have taken the slot while this one waited. A page out of sight that loads
      // again, eg, after a retry, stays there unless it's newer than the one on screen.
      const onScreen = slotsRef.current[visibleIndexRef.current];
      if (slotsRef.current[index]?.id !== slot.id || (onScreen && onScreen.id >= slot.id)) {
        return;
      }
      if (slot.resetsScroll) {
        scrollY.current = 0;
      } else if (scrollY.current !== slot.scrollY) {
        // The page on screen was scrolled while this one loaded
        frames[index].current?.send({ type: 'scroll-to', y: scrollY.current });
      }
      setVisibleIndex(index);
      // Queued content below compares itself with this page, before the next render
      visibleIndexRef.current = index;
      onShow?.(slot.document);
      if (queued.current) {
        start(queued.current, index === 0 ? 1 : 0);
      }
    };

    if (addDelay) {
      window.clearTimeout(showTimers.current[index]);
      showTimers.current[index] = window.setTimeout(show, 500);
    } else {
      show();
    }
  };

  return (
    <div className={parentClassName} data-testid={testId}>
      {slots.map((slot, index) =>
        slot ? (
          <PreviewFrame
            key={slot.id}
            ref={frames[index]}
            className={cn(
              className,
              visibleIndex !== index ? 'z-10 opacity-0' : 'z-20 opacity-100',
            )}
            document={slot.document}
            interactive={interactive}
            scrollY={slot.scrollY}
            siteUrl={siteUrl}
            tabIndex={tabIndex}
            title={`Buffered Preview ${index + 1}`}
            visible={visible && visibleIndex === index}
            // A page that can't render shows its error, as a page that has loaded would show
            onFail={() => handleLoad(index, slot)}
            onLoad={() => handleLoad(index, slot)}
            onNavigate={onNavigate}
            onScroll={(y) => {
              if (visibleIndexRef.current === index) {
                scrollY.current = y;
              }
            }}
          />
        ) : null,
      )}
    </div>
  );
};

export default IframeBuffering;
