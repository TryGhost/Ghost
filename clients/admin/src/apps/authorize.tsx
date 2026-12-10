/**
 * `#/apps/authorize?manifest=<url>`: approving an app the marketplace asked to install. The
 * marketplace opens it in a tab of its own, as an OAuth sign-in would. Admin fetches and checks
 * the app itself, so what the publisher approves is what Ghost found at the manifest URL, never
 * what the marketplace said about it. Full-page, without Admin's sidebar: the app, what it can
 * access and who is approving it, then Deny and Approve.
 */
import React, { useState } from 'react';
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Button,
  LoadingIndicator,
} from '@tryghost/shade/components';
import { Box, Grid, H1, Inline, Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon } from '@tryghost/shade/utils';
import { splitChanges } from '@tryghost/app-contracts';
import { useNavigate, useSearchParams } from '@tryghost/admin-x-framework';
import type { AppInstallationPreview } from '@tryghost/admin-x-framework/api/app-installations';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { AccessIndicator } from './components/access-indicator';
import { AppAuthor, UnverifiedDeveloperBadge } from './components/app-author';
import { AppIcon } from './components/app-icon';
import { AppsGate } from './components/apps-gate';
import { ManifestChanges } from './components/manifest-changes';
import { FailureDetails } from './components/review/failed';
import {
  type Attempted,
  describeFailure,
  failureTitle,
  isRetryable,
} from './components/review/failure-words';
import { NoticeBanner } from './components/review/review-header';
import { useReview } from './components/review/use-review';
import { SectionEyebrow } from './components/section-eyebrow';
import { describeChanges } from './lib/changes';
import { type InstallFailure, installFailureOf } from './lib/install-failure';
import { BROWSE_ROUTE, appRoute } from './lib/routes';

/** The first character a reader sees, emoji and accents included, for an avatar's fallback. */
function initialOf(name: string): string {
  const [first] = new Intl.Segmenter().segment(name);
  return first?.segment ?? '';
}

/** The page's single column, centred on the page. */
const Column: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Stack align="center" className="min-h-full w-full bg-background px-4 py-12" gap="none">
    <Stack className="my-auto w-full max-w-[400px]" gap="none">
      {children}
    </Stack>
  </Stack>
);

const Heading: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <H1 className="text-2xl tracking-tight text-balance">{children}</H1>
);

/**
 * Back to where the publisher was: the tab that opened this one, which closes this one, or
 * Browse in this tab when nothing opened it.
 */
function useLeave() {
  const navigate = useNavigate();
  return () => {
    // The DOM types `opener` as `any`.
    const opener = window.opener as Window | null;
    if (opener) {
      opener.focus();
      window.close();
    }
    if (!window.closed) {
      navigate(BROWSE_ROUTE, { replace: true });
    }
  };
}

/** A heading and a line under it, centred, with the page's buttons below. */
const Outcome: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description: React.ReactNode;
  children?: React.ReactNode;
}> = ({ icon, title, description, children }) => (
  <Column>
    <Stack align="center" className="text-center" gap="md">
      {icon}
      <Stack gap="xs">
        <Heading>{title}</Heading>
        <Text className="text-pretty" tone="secondary">
          {description}
        </Text>
      </Stack>
      {children}
    </Stack>
  </Column>
);

const Failure: React.FC<{
  failure: InstallFailure;
  attempted: Attempted;
  onRetry?: () => void;
}> = ({ failure, attempted, onRetry }) => {
  const leave = useLeave();
  return (
    <Outcome description={describeFailure(failure)} title={failureTitle(failure, attempted)}>
      <Stack className="w-full text-left" gap="md">
        <FailureDetails failure={failure} />
      </Stack>
      <Inline className="mt-2" gap="sm" justify="center">
        <Button variant="outline" onClick={leave}>
          Close
        </Button>
        {onRetry && isRetryable(failure) && <Button onClick={onRetry}>Try again</Button>}
      </Inline>
    </Outcome>
  );
};

/** The app, what it can access and who is approving it, then Deny and Approve. */
const Approval: React.FC<{
  preview: AppInstallationPreview;
  notice?: string;
  isConfirming: boolean;
  onApprove: () => void;
}> = ({ preview, notice, isConfirming, onApprove }) => {
  const leave = useLeave();
  const { data: siteData } = useBrowseSite();
  const { data: user } = useCurrentUser();
  const site = siteData?.site;
  const { manifest, installation } = preview;
  // Moving the site's installation to this app's address: what changes is listed, as in Admin's
  // own review.
  const { fields, scopes } = splitChanges(installation?.changes ?? []);
  const rows = installation ? describeChanges(installation, preview, fields) : [];
  const siteHost = site && URL.parse(site.url)?.host;
  const account = [user?.email, siteHost].filter(Boolean).join(' · ');

  return (
    <Column>
      <Stack align="center" className="pb-8 text-center" gap="lg">
        <AppIcon app={preview} size="xl" />
        <Stack align="center" gap="sm">
          <Heading>
            {manifest.name} wants to access {site?.title ?? 'your site'}
          </Heading>
          <Inline align="center" gap="xs" justify="center" wrap>
            <Text size="sm" tone="secondary">
              By <AppAuthor manifest={manifest} emphasised />
            </Text>
            <UnverifiedDeveloperBadge manifest={manifest} />
          </Inline>
        </Stack>
      </Stack>

      <Stack gap="xl">
        <NoticeBanner notice={notice} />
        {rows.length > 0 && (
          <Stack gap="sm">
            <SectionEyebrow>What changed</SectionEyebrow>
            <ManifestChanges rows={rows} />
          </Stack>
        )}
        <AccessIndicator
          changes={scopes}
          manifest={manifest}
          reviewingUpdate={Boolean(installation)}
        />
      </Stack>

      {/* Which account and site are approving, as an OAuth page shows. */}
      <Box className="mt-6 bg-muted/60" paddingX="lg" paddingY="md" radius="xl">
        <Inline align="center" className="min-w-0" gap="md">
          <Avatar className="size-9">
            {user?.profile_image && <AvatarImage src={user.profile_image} />}
            <AvatarFallback>{user ? initialOf(user.name) : ''}</AvatarFallback>
          </Avatar>
          <Stack className="min-w-0 flex-1 text-left" gap="none">
            <Text size="sm" weight="semibold" truncate>
              {user?.name ?? 'Loading…'}
            </Text>
            <Text size="sm" tone="secondary" truncate>
              {account}
            </Text>
          </Stack>
        </Inline>
      </Box>

      <Grid className="pt-6" columns={2} gap="sm">
        <Button disabled={isConfirming} size="lg" variant="outline" onClick={leave}>
          Deny
        </Button>
        <Button disabled={isConfirming} size="lg" onClick={onApprove}>
          {isConfirming ? 'Approving…' : 'Approve'}
        </Button>
      </Grid>
    </Column>
  );
};

const AuthorizeApp: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const leave = useLeave();
  const manifestUrl = searchParams.get('manifest');
  const { preview, reload, notice, confirmFailure, confirmReviewed, isConfirming } =
    useReview(manifestUrl);
  // What was approved: a new installation, or changes to the site's installation of the app.
  const [approved, setApproved] = useState<{ name: string; changes: boolean }>();

  const reviewed = preview.data;
  const current = reviewed?.installation;
  const approve = (review: AppInstallationPreview) =>
    void confirmReviewed(review, () =>
      setApproved({ name: review.manifest.name, changes: Boolean(review.installation) }),
    );

  let content: React.ReactNode;
  if (approved) {
    content = (
      <Outcome
        description="You can close this tab and go back to where you were."
        icon={
          <div className="grid size-14 place-items-center rounded-full bg-state-success/10">
            <LucideIcon.Check className="size-7 text-state-success" />
          </div>
        }
        title={
          approved.changes
            ? `Changes to ${approved.name} approved`
            : `${approved.name} is installed`
        }
      >
        <Button className="mt-2" variant="outline" onClick={leave}>
          Close this tab
        </Button>
      </Outcome>
    );
  } else if (!manifestUrl) {
    content = <Failure attempted="check" failure={{ kind: 'incomplete-link' }} />;
  } else if (preview.isFetching || !reviewed) {
    content = preview.error ? (
      <Failure
        attempted="check"
        failure={installFailureOf(preview.error)}
        onRetry={() => void reload()}
      />
    ) : (
      <Column>
        <Stack align="center" gap="md">
          <LoadingIndicator size="md" />
          <Text size="sm" tone="secondary">
            Loading app details…
          </Text>
        </Stack>
      </Column>
    );
  } else if (confirmFailure) {
    content = (
      <Failure
        attempted={current ? 'approve' : 'install'}
        failure={confirmFailure}
        onRetry={() => approve(reviewed)}
      />
    );
  } else if (current && current.manifest_url === reviewed.manifest_url) {
    content = (
      <Outcome
        description="There’s nothing to approve. You can open it from here."
        title={`${current.manifest.name} is already installed`}
      >
        <Inline className="mt-2" gap="sm" justify="center">
          <Button variant="outline" onClick={leave}>
            Close
          </Button>
          <Button onClick={() => navigate(appRoute(current.id), { replace: true })}>Open</Button>
        </Inline>
      </Outcome>
    );
  } else {
    content = (
      <Approval
        isConfirming={isConfirming}
        notice={notice}
        preview={reviewed}
        onApprove={() => approve(reviewed)}
      />
    );
  }

  return (
    <Box className="size-full overflow-y-auto" data-testid="app-authorize-page">
      {content}
    </Box>
  );
};

const AuthorizeAppScreen: React.FC = () => (
  <AppsGate>
    <AuthorizeApp />
  </AppsGate>
);

export default AuthorizeAppScreen;
