import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, EmptyIndicator, LoadingIndicator } from '@tryghost/shade/components';
import { Box, Container } from '@tryghost/shade/primitives';
import { LucideIcon } from '@tryghost/shade/utils';
import { useNavigate } from '@tryghost/admin-x-framework';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { useThemeContext } from '@/providers/theme-context';
import { AppsGate } from './components/apps-gate';
import { BrowseHeader } from './components/browse-header';
import { APP_FRAME_ALLOW, appFrameTimeouts, isGhostHost } from './lib/frame';

function httpsUrl(value: unknown) {
  if (typeof value !== 'string') {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

// The configured origin supplies Browse. It gets no installation, session or Admin API bridge.
// It can request a review. Only the publisher can confirm it in Admin.
const Marketplace: React.FC<{ origin: string }> = ({ origin }) => {
  const frame = useRef<HTMLIFrameElement>(null);
  const navigate = useNavigate();
  const { resolvedTheme } = useThemeContext();
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    if (status !== 'loading') {
      return;
    }
    const timer = window.setTimeout(() => setStatus('failed'), appFrameTimeouts.ready);
    return () => window.clearTimeout(timer);
  }, [status]);

  useLayoutEffect(() => {
    function receive({ source, origin: sender, data }: MessageEvent<unknown>) {
      if (!frame.current || source !== frame.current.contentWindow || sender !== origin) {
        return;
      }
      if (!data || typeof data !== 'object' || !('type' in data)) {
        return;
      }
      if (data.type === 'ghost:marketplace:ready') {
        setStatus('ready');
      } else if (
        status === 'ready' &&
        data.type === 'ghost:marketplace:review' &&
        'manifestUrl' in data
      ) {
        const manifest = httpsUrl(data.manifestUrl);
        if (manifest) {
          navigate('/apps/install?' + new URLSearchParams({ manifest: manifest.href }).toString());
        }
      }
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [navigate, origin, status]);

  function initialize() {
    setStatus('loading');
    frame.current?.contentWindow?.postMessage(
      { type: 'ghost:marketplace:init', theme: resolvedTheme },
      origin,
    );
  }

  if (status === 'failed') {
    return (
      <EmptyIndicator
        actions={<Button onClick={() => setStatus('loading')}>Try again</Button>}
        title="Couldn’t load the marketplace"
      >
        <LucideIcon.CloudOff />
      </EmptyIndicator>
    );
  }

  return (
    <>
      {status === 'loading' && <LoadingIndicator size="md" />}
      <iframe
        key={resolvedTheme}
        ref={frame}
        allow={APP_FRAME_ALLOW}
        className="h-96 w-full border-0"
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin"
        src={origin}
        style={{ display: status === 'ready' ? 'block' : 'none' }}
        title="App marketplace"
        onLoad={initialize}
      />
    </>
  );
};

const PlatformMarketplace: React.FC = () => {
  const { data } = useBrowseConfig({ refetchOnMount: false });
  const site = useBrowseSite();
  const configured = data?.config.platformApps?.marketplace;
  if (!configured) {
    return (
      <EmptyIndicator
        description="Apps you can install will show up here."
        title="No apps to browse yet"
      >
        <LucideIcon.LayoutGrid />
      </EmptyIndicator>
    );
  }
  if (site.isLoading) {
    return <LoadingIndicator size="md" />;
  }
  const url = httpsUrl(configured);
  if (
    !site.data ||
    !url ||
    url.href !== url.origin + '/' ||
    isGhostHost(url, [window.location.href, site.data.site.url])
  ) {
    return (
      <EmptyIndicator title="Couldn’t load the marketplace">
        <LucideIcon.CloudOff />
      </EmptyIndicator>
    );
  }
  return <Marketplace key={url.origin} origin={url.origin} />;
};

export const AppsBrowse: React.FC = () => (
  <Box className="size-full" data-testid="apps-browse-page">
    <BrowseHeader />
    <Container className="px-(--page-gutter) pb-16" size="page">
      <PlatformMarketplace />
    </Container>
  </Box>
);

const Browse: React.FC = () => (
  <AppsGate>
    <AppsBrowse />
  </AppsGate>
);

export default Browse;
