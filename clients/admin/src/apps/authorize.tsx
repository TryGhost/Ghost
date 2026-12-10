/**
 * `#/apps/authorize?manifest=<url>&from=<route>`: approving an app the marketplace asked to
 * install. It opens in place of the marketplace, as an OAuth sign-in would. Admin fetches and
 * checks the app itself, so what the publisher approves is what Ghost found at the manifest URL,
 * never what the marketplace said about it. Full-page, without Admin's sidebar: the app, what it
 * can access and who is approving it, then Deny and Approve. Approve opens the app, and Deny goes
 * back to the marketplace's route the publisher came from.
 */
import React from 'react';
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Button,
  LoadingIndicator,
} from '@tryghost/shade/components';
import { Box, Grid, H1, Inline, Stack, Text } from '@tryghost/shade/primitives';
import { splitChanges } from '@tryghost/app-contracts';
import { Navigate, useNavigate, useSearchParams } from '@tryghost/admin-x-framework';
import type { AppInstallationPreview } from '@tryghost/admin-x-framework/api/app-installations';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { TrustNote } from './components/access-indicator';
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
import { PermissionList } from './components/review/permission-list';
import { NoticeBanner } from './components/review/review-header';
import { useReview } from './components/review/use-review';
import { SectionEyebrow } from './components/section-eyebrow';
import { isAppLocation } from './lib/app-path';
import { describeChanges } from './lib/changes';
import { type InstallFailure, installFailureOf } from './lib/install-failure';
import { BROWSE_ROUTE, appRoute } from './lib/routes';

/** The first character a reader sees, emoji and accents included, for an avatar's fallback. */
function initialOf(name: string): string {
  const [first] = new Intl.Segmenter().segment(name);
  return first?.segment ?? '';
}

/**
 * Where leaving without installing goes: the marketplace's route the publisher came from, such as
 * the app's listing, or Browse when the link names none of the marketplace's routes.
 */
function backTo(from: string | null): string {
  return from && isAppLocation(BROWSE_ROUTE, { pathname: from }) ? from : BROWSE_ROUTE;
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

const Failure: React.FC<{
  failure: InstallFailure;
  attempted: Attempted;
  onBack: () => void;
  onRetry?: () => void;
}> = ({ failure, attempted, onBack, onRetry }) => (
  <Column>
    <Stack align="center" className="text-center" gap="md">
      <Stack gap="xs">
        <Heading>{failureTitle(failure, attempted)}</Heading>
        <Text className="text-pretty" tone="secondary">
          {describeFailure(failure)}
        </Text>
      </Stack>
      <Stack className="w-full text-left" gap="md">
        <FailureDetails failure={failure} />
      </Stack>
      <Inline className="mt-2" gap="sm" justify="center">
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
        {onRetry && isRetryable(failure) && <Button onClick={onRetry}>Try again</Button>}
      </Inline>
    </Stack>
  </Column>
);

/** The app, what it can access and who is approving it, then Deny and Approve. */
const Approval: React.FC<{
  preview: AppInstallationPreview;
  notice?: string;
  isConfirming: boolean;
  onApprove: () => void;
  onDeny: () => void;
}> = ({ preview, notice, isConfirming, onApprove, onDeny }) => {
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
        <Heading>
          {manifest.name} wants to access {site?.title ?? 'your site'}
        </Heading>
      </Stack>

      <Stack gap="xl">
        <NoticeBanner notice={notice} />
        {rows.length > 0 && (
          <Stack gap="sm">
            <SectionEyebrow>What changed</SectionEyebrow>
            <ManifestChanges rows={rows} />
          </Stack>
        )}
        <PermissionList changes={scopes} manifest={manifest} />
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
        <Button disabled={isConfirming} size="lg" variant="outline" onClick={onDeny}>
          Deny
        </Button>
        <Button disabled={isConfirming} size="lg" onClick={onApprove}>
          {isConfirming ? 'Approving…' : 'Approve'}
        </Button>
      </Grid>

      <div className="mt-6 text-center text-pretty">
        <TrustNote manifest={manifest} reviewingUpdate={Boolean(installation)} />
      </div>
    </Column>
  );
};

const AuthorizeApp: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const manifestUrl = searchParams.get('manifest');
  const back = () => navigate(backTo(searchParams.get('from')), { replace: true });
  const { preview, reload, notice, confirmFailure, confirmReviewed, isConfirming } =
    useReview(manifestUrl);

  const reviewed = preview.data;
  const current = reviewed?.installation;
  // Approving opens the app: the new installation, or the site's one it approved changes to.
  const approve = (review: AppInstallationPreview) =>
    void confirmReviewed(review, (installed) => {
      const id = installed?.id ?? review.installation?.id;
      if (id) {
        navigate(appRoute(id), { replace: true });
      }
    });

  let content: React.ReactNode;
  if (!manifestUrl) {
    content = <Failure attempted="check" failure={{ kind: 'incomplete-link' }} onBack={back} />;
  } else if (preview.isFetching || !reviewed) {
    content = preview.error ? (
      <Failure
        attempted="check"
        failure={installFailureOf(preview.error)}
        onBack={back}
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
        onBack={back}
        onRetry={() => approve(reviewed)}
      />
    );
  } else if (current && current.manifest_url === reviewed.manifest_url) {
    // The site has this app already, so there's nothing to approve: open it.
    return <Navigate to={appRoute(current.id)} replace />;
  } else {
    content = (
      <Approval
        isConfirming={isConfirming}
        notice={notice}
        preview={reviewed}
        onApprove={() => approve(reviewed)}
        onDeny={back}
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
