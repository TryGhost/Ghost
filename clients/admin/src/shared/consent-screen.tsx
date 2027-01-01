import React, { useLayoutEffect, useRef } from 'react';
import { Button } from '@tryghost/shade/components';
import { Box, Stack, Text } from '@tryghost/shade/primitives';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { useStandaloneScreen } from './standalone-screen';

/** A focused Admin page. The caller owns the grant, its warnings and where to go afterwards. */
export function ConsentScreen({
  children,
  testId,
  onCancel,
}: {
  children: React.ReactNode;
  testId: string;
  onCancel?: () => void;
}) {
  useStandaloneScreen();
  const page = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    page.current?.focus();
  }, []);
  return (
    <div
      ref={page}
      className="size-full overflow-y-auto bg-muted/40 outline-none"
      data-testid={testId}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          onCancel
        ) {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <Stack align="center" className="min-h-full px-4 py-8 wrap-anywhere" justify="center">
        {children}
      </Stack>
    </div>
  );
}

type ConsentCardProps = {
  identity: React.ReactNode;
  children: React.ReactNode;
  action: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

function publicationAddress(url: string) {
  try {
    const { host, pathname } = new URL(url);
    return host + pathname.replace(/\/$/, '');
  } catch {
    return undefined;
  }
}

/** The signed-in account and publication come from Ghost, independently of the requesting client. */
export function ConsentCard({
  identity,
  children,
  action,
  busy,
  onCancel,
  onConfirm,
}: ConsentCardProps) {
  const { data: user } = useCurrentUser();
  const { data } = useBrowseSite();
  const site = data?.site;
  const address = site && publicationAddress(site.url);
  return (
    <div className="grid w-full max-w-[900px] overflow-hidden rounded-2xl border border-border-default bg-background shadow-sm md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <Stack className="min-w-0 bg-muted/60 p-6 md:p-8" gap="xl">
        {identity}
        <Stack className="mt-auto" gap="md">
          <Stack gap="none">
            <Text size="xs" tone="secondary">
              Publication
            </Text>
            <Text weight="semibold">{site?.title ?? 'Your site'}</Text>
            <Text size="sm" tone="secondary">
              {address}
            </Text>
          </Stack>
          <Stack gap="none">
            <Text size="xs" tone="secondary">
              Signed in as
            </Text>
            <Text weight="semibold">{user?.name}</Text>
          </Stack>
        </Stack>
      </Stack>
      <Stack className="min-w-0 p-6 md:p-8" gap="xl">
        {children}
        <div className="mt-auto grid gap-2 min-[400px]:grid-cols-2">
          <Button disabled={busy} size="lg" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={busy} size="lg" onClick={onConfirm}>
            {action}
          </Button>
        </div>
      </Stack>
    </div>
  );
}

/** Loading, failure, or a request that no longer needs consent. */
export function ConsentMessage({ children }: { children: React.ReactNode }) {
  return (
    <Box
      className="w-full max-w-md border border-border-default bg-background shadow-sm"
      padding="xl"
      radius="xl"
    >
      <Stack gap="xl">{children}</Stack>
    </Box>
  );
}
