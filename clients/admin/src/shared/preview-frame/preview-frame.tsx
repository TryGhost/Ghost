import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { z } from 'zod';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { Button } from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import {
  RENDERER_READY_MESSAGE,
  RENDERER_RENDER_MESSAGE,
  RENDERER_SANDBOX,
  RENDERER_TIMEOUT,
  RENDERER_VERSION,
  STILL_RENDERER_SANDBOX,
  getRendererUrl,
} from './renderer';
import {
  type PreviewCommand,
  type PreviewOptions,
  preparePreviewDocument,
  readPreviewMessage,
  toPreviewCommand,
} from './preview-document';

const rendererReadySchema = z.object({
  type: z.literal(RENDERER_READY_MESSAGE),
  version: z.literal(RENDERER_VERSION),
  token: z.string(),
});

// A page that reloads itself is rendered again, up to this many times in all, and then fails: the
// page can send ready messages of its own, as often as it likes
const MAX_RENDERS = 5;

/**
 * In place of a preview that can't render: without a renderer it can use, retrying won't help, so
 * it says what's missing. Where retrying could help, it offers that instead.
 */
function PreviewError({ onRetry }: { onRetry?: () => void }) {
  return (
    <Stack
      align="center"
      className="size-full bg-background px-4 text-center text-foreground"
      gap="md"
      justify="center"
    >
      <Text tone="secondary">
        {onRetry
          ? "The preview didn't load. Check your connection and try again."
          : "Previews need a renderer. Check security.embedPreviewUrl in Ghost's config."}
      </Text>
      {onRetry && (
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      )}
    </Stack>
  );
}

export type PreviewDocument = {
  /** The page's html, as the site served it. */
  html: string;
  /** The page's own address. */
  pageUrl: string;
};

export type PreviewFrameHandle = {
  /** Sends the preview a command, once it has loaded. */
  send: (command: PreviewCommand) => void;
};

type PreviewFrameProps = {
  document: PreviewDocument;
  /** The site's address: links the preview asks to follow must stay under it. */
  siteUrl: string;
  /**
   * Follows links and opens popups, and the page takes the pointer. Off, Admin follows none of the
   * page's links and its frame opens nothing; ignoring the pointer is the page's own, best effort.
   * Fixed for the frame's life, like the document: to change it, give the component a new `key`.
   */
  interactive?: boolean;
  /**
   * With `interactive`, a link to any http(s) address opens in a new tab, as from an email
   * client, a `mailto:` link opens the mail app, a link to a place in the page scrolls to it, and
   * none is followed in the frame. Fixed for the frame's life.
   */
  linksInNewTab?: boolean;
  /**
   * Runs none of the page's own scripts and shows no frames or plugins, as in an email client.
   * Fixed for the frame's life.
   */
  withoutScripts?: boolean;
  /** Where the page starts scrolled to. */
  scrollY?: number;
  onLoad?: () => void;
  /**
   * Called with the page's height once it has loaded and whenever it changes. The page measures
   * itself only when the frame is made with this.
   */
  onHeight?: (height: number) => void;
  onScroll?: (y: number) => void;
  onNavigate?: (url: string) => void;
  /** The page can't render, and an error shows in its place. */
  onFail?: () => void;
  className?: string;
  title?: string;
  /** -1 keeps the frame out of the keyboard's tab order. */
  tabIndex?: number;
  /** False when out of sight: nothing in it can then be focused, used or read out. */
  visible?: boolean;
};

/**
 * Shows a site page in a sandboxed frame on the renderer's origin, separate from Admin: the page
 * talks to Admin only by message. Each document renders once; a new one needs a new frame, so
 * give the component a new `key` with it. Without a renderer, or when it doesn't answer or can't
 * load the site's files, an error shows instead, with a retry where one could help.
 */
const PreviewFrame = forwardRef<PreviewFrameHandle, PreviewFrameProps>(function PreviewFrame(
  {
    document: previewDocument,
    siteUrl,
    interactive = false,
    linksInNewTab = false,
    withoutScripts = false,
    scrollY = 0,
    onLoad,
    onHeight,
    onScroll,
    onNavigate,
    onFail,
    className,
    title = 'Preview',
    tabIndex,
    visible,
  },
  ref,
) {
  // The config Admin has already loaded, as each new frame would otherwise ask again. A failure
  // shows in the frame's place, with a retry, rather than as a toast as well.
  const {
    data: configData,
    isError: configFailed,
    refetch: refetchConfig,
  } = useBrowseConfig({ refetchOnMount: false, defaultErrorHandler: false });
  const embedPreviewUrl = configData?.config.security?.embedPreviewUrl;
  // Which renderer to use isn't known until the config has loaded
  const configSettled = Boolean(configData) || configFailed;
  const renderer = useMemo(
    () => getRendererUrl(embedPreviewUrl, window.location.origin),
    [embedPreviewUrl],
  );
  // Each retry renders the page again in a new frame
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const loadedRef = useRef(false);
  // The retry button goes when the frame comes, so focus moves to the frame
  const focusFrameRef = useRef(false);
  // What shows in the frame's place, before the config has loaded or when the page can't render
  const standInRef = useRef<HTMLElement | null>(null);

  // Callbacks change every render, but mustn't restart the handshake. Synced before the effects
  // below run.
  const handlers = useRef({ onLoad, onHeight, onScroll, onNavigate, onFail });
  const options = useRef({ scrollY, siteUrl });
  useLayoutEffect(() => {
    handlers.current = { onLoad, onHeight, onScroll, onNavigate, onFail };
    options.current = { scrollY, siteUrl };
  });
  // The frame's sandbox is set when it's made, so the rest follows it
  const [fixedInteractive] = useState(interactive);
  const [fixedOptions] = useState({
    linksInNewTab,
    withoutScripts,
    reportHeight: Boolean(onHeight),
  });

  const fail = () => {
    setFailed(true);
    handlers.current.onFail?.();
  };
  const retry = () => {
    focusFrameRef.current = true;
    setFailed(false);
    setAttempt((current) => current + 1);
  };

  // Without a renderer it can use, the preview fails as soon as that's known
  const unavailable = configSettled && !renderer;
  useEffect(() => {
    if (unavailable) {
      handlers.current.onFail?.();
    }
  }, [unavailable]);

  // Runs in the commit that adds the frame, so it listens before a cached renderer can answer
  useLayoutEffect(() => {
    loadedRef.current = false;
    const iframe = iframeRef.current;
    if (!renderer || failed || !iframe) {
      return;
    }
    if (focusFrameRef.current) {
      focusFrameRef.current = false;
      // A frame out of sight can't be focused, though it isn't inert yet
      if (visible !== false) {
        iframe.focus();
      }
    }
    const rendererOrigin = renderer.origin;
    let rendered = false;
    let renders = 0;
    let prepareOptions: PreviewOptions | null = null;
    // A frame fails once, however many ways it does before its listener goes
    let frameFailed = false;
    const failFrame = () => {
      if (!frameFailed) {
        frameFailed = true;
        fail();
      }
    };

    const handleMessage = (event: MessageEvent) => {
      if (!iframe.contentWindow || event.source !== iframe.contentWindow) {
        return;
      }

      // Each time the renderer loads, including when the page reloads itself, it's sent the page
      const ready =
        event.origin === rendererOrigin ? rendererReadySchema.safeParse(event.data) : null;
      if (ready?.success) {
        if (renders >= MAX_RENDERS) {
          failFrame();
          return;
        }
        renders += 1;
        const { token } = ready.data;
        rendered = true;
        window.clearTimeout(timeout);
        // A page that reloads itself starts where it did the first time, with a new nonce
        prepareOptions ??= {
          pageUrl: previewDocument.pageUrl,
          adminOrigin: window.location.origin,
          interactive: fixedInteractive,
          ...fixedOptions,
          scrollY: options.current.scrollY,
        };
        const html = preparePreviewDocument(previewDocument.html, prepareOptions);
        iframe.contentWindow.postMessage(
          { type: RENDERER_RENDER_MESSAGE, version: RENDERER_VERSION, token, sizing: false, html },
          rendererOrigin,
        );
        return;
      }

      const message = readPreviewMessage(event, {
        source: iframe.contentWindow,
        origin: rendererOrigin,
        siteUrl: options.current.siteUrl,
      });
      if (!message) {
        return;
      }

      switch (message.type) {
        case 'loaded': {
          // The helper reports loading once; the page could send more
          if (loadedRef.current) {
            return;
          }
          // Every stylesheet and script failing means the renderer can't load the site, eg,
          // Ghost on a private network, which browsers don't let a public page load from
          const resources = message.stylesheets + message.scripts;
          if (resources > 0 && message.failedStylesheets + message.failedScripts >= resources) {
            failFrame();
            return;
          }
          loadedRef.current = true;
          handlers.current.onLoad?.();
          break;
        }
        case 'height':
          if (loadedRef.current) {
            handlers.current.onHeight?.(message.height);
          }
          break;
        case 'scroll':
          handlers.current.onScroll?.(message.y);
          break;
        case 'navigate':
          // The page can send this whatever the helper does with clicks, so Admin checks
          // interactivity itself
          if (fixedInteractive && !fixedOptions.linksInNewTab) {
            handlers.current.onNavigate?.(message.url);
          }
          break;
      }
    };

    window.addEventListener('message', handleMessage);

    // The renderer can be blocked, offline, or not serve this version yet
    const timeout = window.setTimeout(() => {
      if (!rendered) {
        failFrame();
      }
    }, RENDERER_TIMEOUT);

    return () => {
      window.removeEventListener('message', handleMessage);
      window.clearTimeout(timeout);
    };
    // The document and renderer are fixed for the frame's life; a new document gets a new key
  }, [renderer, attempt, failed]);

  // Through the DOM, as React 18 has no inert prop
  useLayoutEffect(() => {
    const element = standInRef.current ?? iframeRef.current;
    if (element) {
      element.inert = visible === false;
    }
  });

  useImperativeHandle(
    ref,
    () => ({
      send(command) {
        const iframe = iframeRef.current;
        if (!renderer || !loadedRef.current || !iframe?.contentWindow) {
          return;
        }
        iframe.contentWindow.postMessage(toPreviewCommand(command), renderer.origin);
      },
    }),
    [renderer],
  );

  if (!configSettled) {
    return (
      <iframe
        ref={(element) => {
          standInRef.current = element;
        }}
        aria-hidden={visible === false || undefined}
        className={className}
        data-visible={visible}
        tabIndex={tabIndex}
        title={title}
      />
    );
  }

  let onRetry: (() => void) | undefined;
  if (renderer) {
    onRetry = retry;
  } else if (!configData) {
    // Which renderer to use isn't known without the config, which may load another time
    onRetry = () => {
      focusFrameRef.current = true;
      void refetchConfig().then(({ data }) => {
        // No frame came, so none that comes later takes focus
        if (!getRendererUrl(data?.config.security?.embedPreviewUrl, window.location.origin)) {
          focusFrameRef.current = false;
        }
      });
    };
  }

  if (!renderer || failed) {
    return (
      <div
        ref={(element) => {
          standInRef.current = element;
        }}
        aria-hidden={visible === false || undefined}
        className={className}
        data-page-url={previewDocument.pageUrl}
        data-visible={visible}
        role="alert"
      >
        <PreviewError onRetry={onRetry} />
      </div>
    );
  }

  return (
    <iframe
      key={attempt}
      ref={iframeRef}
      aria-hidden={visible === false || undefined}
      className={className}
      data-page-url={previewDocument.pageUrl}
      data-renderer={renderer.origin}
      data-visible={visible}
      frameBorder="0"
      referrerPolicy="no-referrer"
      sandbox={fixedInteractive ? RENDERER_SANDBOX : STILL_RENDERER_SANDBOX}
      src={renderer.href}
      tabIndex={tabIndex}
      title={title}
    />
  );
});

export default PreviewFrame;
