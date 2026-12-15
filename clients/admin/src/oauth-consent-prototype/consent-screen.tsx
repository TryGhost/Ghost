/**
 * PROTOTYPE (oauthExternalClients): the "Connect to Ghost" consent screen.
 *
 * Better Auth's OAuth provider sends the browser here (`#/oauth/consent?<signed query>`) when an
 * external client asks for access. A signed-out visitor goes through sign-in first and comes
 * back. Approve and Cancel post the signed query back to `/oauth2/consent`, which answers where
 * to go: the client's redirect URI with a code, or with `error=access_denied`.
 *
 * Three layouts for design to compare, switched with `&variant=` or the panel in the corner.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { getGhostPaths } from '@tryghost/admin-x-framework/helpers';
import {
  Badge,
  Banner,
  Button,
  Checkbox,
  LoadingIndicator,
  Separator,
} from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { cn } from '@tryghost/shade/utils';
import { NotFound } from '@/shared/not-found';
import {
  type ConsentDetails,
  type ConsentScopeGroup,
  fetchConsentDetails,
  submitConsent,
} from './api';

const VARIANTS = ['card', 'split', 'granular'] as const;
type Variant = (typeof VARIANTS)[number];
const VARIANT_KEY = 'ghost-oauth-consent-variant';
const VARIANT_LABELS: Record<Variant, string> = {
  card: 'A · Card',
  split: 'B · Split',
  granular: 'C · Choose scopes',
};

const isVariant = (value: string | null): value is Variant =>
  (VARIANTS as readonly string[]).includes(value ?? '');

/** The query the provider signed: everything but our own `variant` switch, in order. */
function signedQueryOf(search: string): string {
  const params = new URLSearchParams(search);
  params.delete('variant');
  return params.toString();
}

const hostOf = (uri: string | null | undefined) => {
  try {
    return uri ? new URL(uri).host : null;
  } catch {
    return null;
  }
};

const isLoopback = (host: string | null) =>
  !!host && /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host);

/** A letter tile until clients carry a logo */
const ClientLogo: React.FC<{ name: string; icon: string | null; size?: 'md' | 'lg' }> = ({
  name,
  icon,
  size = 'lg',
}) => {
  const box = size === 'lg' ? 'size-14 text-xl' : 'size-10 text-md';
  return icon ? (
    <img alt="" className={cn('rounded-xl object-cover', box)} src={icon} />
  ) : (
    <div
      className={cn(
        'flex items-center justify-center rounded-xl bg-text-primary font-semibold text-surface-page',
        box,
      )}
    >
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
};

const SiteLogo: React.FC<{ icon?: string | null; title: string }> = ({ icon, title }) =>
  icon ? (
    <img alt="" className="size-14 rounded-xl object-cover" src={icon} />
  ) : (
    <div className="flex size-14 items-center justify-center rounded-xl bg-[var(--accent-color,#15171a)] text-xl font-semibold text-white">
      {title.slice(0, 1).toUpperCase()}
    </div>
  );

/** Grouped scope lines, with what the user's role can't grant set apart. */
const ScopeList: React.FC<{
  groups: ConsentScopeGroup[];
  selected?: ReadonlySet<string>;
  onToggle?: (scope: string, on: boolean) => void;
}> = ({ groups, selected, onToggle }) => (
  <ul className="m-0 flex list-none flex-col gap-4 p-0" data-testid="oauth-consent-scopes">
    {groups.map((group) => (
      <li key={group.resource}>
        <Stack gap="xs">
          <Text size="sm" weight="semibold">
            {group.title}
          </Text>
          <ul className={cn('m-0 flex list-none flex-col gap-1.5 p-0', !onToggle && 'pl-0')}>
            {group.scopes.map((each) => (
              <li key={each.scope} className="flex items-start gap-2">
                {onToggle ? (
                  <Checkbox
                    aria-label={each.wording}
                    checked={selected?.has(each.scope) ?? false}
                    className="mt-0.5"
                    disabled={!each.grantable}
                    onCheckedChange={(on) => onToggle(each.scope, on === true)}
                  />
                ) : (
                  <span
                    className={cn(
                      'mt-1.5 size-1.5 shrink-0 rounded-full',
                      each.grantable ? 'bg-text-secondary' : 'bg-text-tertiary',
                    )}
                    aria-hidden
                  />
                )}
                <Text
                  as="span"
                  className={cn(!each.grantable && 'line-through decoration-text-tertiary')}
                  size="sm"
                  tone={each.grantable ? 'secondary' : 'tertiary'}
                >
                  {each.wording}
                </Text>
                {!each.grantable && (
                  <Badge className="ml-auto shrink-0" variant="warning">
                    Your role can’t
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        </Stack>
      </li>
    ))}
  </ul>
);

interface Model {
  details: ConsentDetails;
  siteTitle: string;
  siteIcon: string | null;
  siteHost: string | null;
  userName: string;
  userEmail: string;
  redirectHost: string | null;
  ungrantable: string[];
  busy: boolean;
  error: string | null;
  onApprove: (scopes?: string[]) => void;
  onCancel: () => void;
}

const SignedInAs: React.FC<{ m: Model }> = ({ m }) => (
  <Inline align="center" gap="xs" wrap>
    <Text size="sm" tone="secondary">
      Signed in as{' '}
      <Text as="span" size="sm" weight="semibold">
        {m.userName}
      </Text>{' '}
      ({m.userEmail}){m.details.role ? `, ${m.details.role}` : ''}.
    </Text>
    <a
      className="text-sm text-text-secondary underline"
      href={`${getGhostPaths().adminRoot}#/signout`}
    >
      Not you?
    </a>
  </Inline>
);

const Warnings: React.FC<{ m: Model }> = ({ m }) => (
  <>
    {m.details.client.source === 'metadata_document' && (
      <Banner data-testid="oauth-consent-unverified" size="md" variant="warning">
        <Text as="p" size="sm">
          Ghost hasn’t verified this app. Its name and details come from{' '}
          <strong>{m.details.client.metadata_host}</strong>. Only continue if you trust that site
          and started this connection yourself.
        </Text>
      </Banner>
    )}
    {m.ungrantable.length > 0 && (
      <Banner data-testid="oauth-consent-ungrantable" size="md" variant="info">
        <Text as="p" size="sm">
          {m.details.client.name} asked for {m.ungrantable.length} permission
          {m.ungrantable.length === 1 ? '' : 's'} your role doesn’t have. It won’t get{' '}
          {m.ungrantable.length === 1 ? 'it' : 'them'}.
        </Text>
      </Banner>
    )}
    {m.details.unknown_scopes.length > 0 && (
      <Text size="xs" tone="tertiary">
        Ignored unknown scopes: {m.details.unknown_scopes.join(', ')}
      </Text>
    )}
    {m.error && (
      <Banner size="md" variant="destructive">
        <Text as="p" size="sm">
          {m.error}
        </Text>
      </Banner>
    )}
  </>
);

const RedirectNote: React.FC<{ m: Model }> = ({ m }) => (
  <Text size="xs" tone="tertiary">
    {isLoopback(m.redirectHost)
      ? `You’ll go back to an app running on this computer (${m.redirectHost}).`
      : `You’ll be sent to ${m.redirectHost ?? 'the app'}.`}{' '}
    You can disconnect it any time from your staff profile.
  </Text>
);

const Actions: React.FC<{ m: Model; scopes?: string[]; label?: string }> = ({
  m,
  scopes,
  label = 'Allow access',
}) => (
  <Inline gap="sm" justify="end">
    <Button
      data-testid="oauth-consent-cancel"
      disabled={m.busy}
      variant="outline"
      onClick={m.onCancel}
    >
      Cancel
    </Button>
    <Button
      data-testid="oauth-consent-approve"
      disabled={m.busy || (scopes !== undefined && scopes.length === 0)}
      onClick={() => m.onApprove(scopes)}
    >
      {label}
    </Button>
  </Inline>
);

/** A: one narrow card, the shape most providers use. */
const CardVariant: React.FC<{ m: Model }> = ({ m }) => (
  <div className="bg-surface-elevated-1 mx-auto w-full max-w-[460px] rounded-2xl border border-border p-8 shadow-sm">
    <Stack gap="lg">
      <Inline align="center" gap="md" justify="center">
        <ClientLogo icon={m.details.client.icon} name={m.details.client.name} />
        <span className="text-text-tertiary">⇄</span>
        <SiteLogo icon={m.siteIcon} title={m.siteTitle} />
      </Inline>
      <Stack align="center" gap="xs">
        <Text as="h1" className="text-center" size="xl" weight="semibold">
          {m.details.client.name} wants to connect to {m.siteTitle}
        </Text>
        {m.details.client.metadata_host && (
          <Text size="xs" tone="tertiary">
            from {m.details.client.metadata_host}
          </Text>
        )}
        <SignedInAs m={m} />
      </Stack>
      <Warnings m={m} />
      <Separator />
      <Stack gap="sm">
        <Text size="sm" tone="secondary">
          It will be able to act as you to:
        </Text>
        <ScopeList groups={m.details.scopes} />
      </Stack>
      <Separator />
      <RedirectNote m={m} />
      <Actions m={m} />
    </Stack>
  </div>
);

/** B: who's asking on the left, what they get on the right. */
const SplitVariant: React.FC<{ m: Model }> = ({ m }) => (
  <div className="bg-surface-elevated-1 mx-auto grid w-full max-w-[880px] overflow-hidden rounded-2xl border border-border shadow-sm md:grid-cols-[320px_1fr]">
    <div className="flex flex-col gap-6 bg-surface-page p-8">
      <ClientLogo icon={m.details.client.icon} name={m.details.client.name} />
      <Stack gap="xs">
        <Text size="xs" tone="tertiary" weight="semibold">
          CONNECT TO GHOST
        </Text>
        <Text as="h1" size="2xl" weight="semibold">
          {m.details.client.name}
        </Text>
        <Text size="sm" tone="secondary">
          wants access to {m.siteTitle}
          {m.siteHost ? ` (${m.siteHost})` : ''}
        </Text>
      </Stack>
      <Stack gap="sm">
        <Detail
          label="Acting as"
          value={`${m.userName}${m.details.role ? ` · ${m.details.role}` : ''}`}
        />
        <Detail label="Returns to" value={m.redirectHost ?? 'unknown'} />
        <Detail
          label="Identified by"
          value={m.details.client.metadata_host ?? 'Ghost (built in)'}
        />
      </Stack>
      <div className="mt-auto">
        <SignedInAs m={m} />
      </div>
    </div>
    <div className="flex flex-col gap-6 p-8">
      <Warnings m={m} />
      <Stack gap="sm">
        <Text size="lg" weight="semibold">
          What it can do
        </Text>
        <ScopeList groups={m.details.scopes} />
      </Stack>
      <div className="mt-auto flex flex-col gap-4">
        <RedirectNote m={m} />
        <Actions label={`Connect ${m.details.client.name}`} m={m} />
      </div>
    </div>
  </div>
);

const Detail: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <Inline gap="sm" justify="between">
    <Text size="sm" tone="tertiary">
      {label}
    </Text>
    <Text size="sm" weight="medium">
      {value}
    </Text>
  </Inline>
);

/** C: the user unticks what they don't want to give; only ticked scopes are granted. */
const GranularVariant: React.FC<{ m: Model }> = ({ m }) => {
  const grantable = useMemo(
    () =>
      m.details.scopes.flatMap((group) =>
        group.scopes.filter((each) => each.grantable).map((each) => each.scope),
      ),
    [m.details.scopes],
  );
  const [selected, setSelected] = useState<Set<string>>(() => new Set(grantable));
  const toggle = (scope: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) {
        next.add(scope);
      } else {
        next.delete(scope);
      }
      return next;
    });
  return (
    <div className="bg-surface-elevated-1 mx-auto w-full max-w-[560px] rounded-2xl border border-border p-8 shadow-sm">
      <Stack gap="lg">
        <Inline align="center" gap="md">
          <ClientLogo icon={m.details.client.icon} name={m.details.client.name} size="md" />
          <Stack gap="none">
            <Text as="h1" size="lg" weight="semibold">
              Connect {m.details.client.name}
            </Text>
            <Text size="sm" tone="secondary">
              to {m.siteTitle}
            </Text>
          </Stack>
        </Inline>
        <SignedInAs m={m} />
        <Warnings m={m} />
        <Stack gap="sm">
          <Inline justify="between">
            <Text size="sm" weight="semibold">
              Choose what it can do
            </Text>
            <Text size="xs" tone="tertiary">
              {selected.size} of {grantable.length} selected
            </Text>
          </Inline>
          <ScopeList groups={m.details.scopes} selected={selected} onToggle={toggle} />
        </Stack>
        <RedirectNote m={m} />
        <Actions
          label={selected.size === grantable.length ? 'Allow access' : 'Allow selected'}
          m={m}
          scopes={[...selected]}
        />
      </Stack>
    </div>
  );
};

const VariantPanel: React.FC<{ variant: Variant; onChange: (v: Variant) => void }> = ({
  variant,
  onChange,
}) => (
  <div className="fixed right-4 bottom-4 z-50 flex flex-col gap-2 rounded-xl border border-border bg-surface-elevated-2 p-3 shadow-md">
    <Text size="xs" tone="tertiary" weight="semibold">
      PROTOTYPE · LAYOUT
    </Text>
    <Inline gap="xs">
      {VARIANTS.map((each) => (
        <Button
          key={each}
          data-testid={`oauth-consent-variant-${each}`}
          size="sm"
          variant={each === variant ? 'default' : 'outline'}
          onClick={() => onChange(each)}
        >
          {VARIANT_LABELS[each]}
        </Button>
      ))}
    </Inline>
  </div>
);

const ConsentScreen: React.FC = () => {
  const enabled = useFeatureFlag('oauthExternalClients');
  const location = useLocation();
  const navigate = useNavigate();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const oauthQuery = useMemo(() => signedQueryOf(location.search), [location.search]);
  const clientId = params.get('client_id') ?? '';
  const scope = params.get('scope') ?? '';
  const redirectUri = params.get('redirect_uri');

  const [variant, setVariantState] = useState<Variant>(() => {
    const fromUrl = params.get('variant');
    if (isVariant(fromUrl)) {
      return fromUrl;
    }
    const stored = window.localStorage.getItem(VARIANT_KEY);
    return isVariant(stored) ? stored : 'card';
  });
  const setVariant = (next: Variant) => {
    window.localStorage.setItem(VARIANT_KEY, next);
    setVariantState(next);
    const search = new URLSearchParams(location.search);
    search.set('variant', next);
    navigate(`/oauth/consent?${search}`, { replace: true });
  };

  const { data: site } = useBrowseSite();
  const { data: user } = useCurrentUser();
  const [details, setDetails] = useState<ConsentDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!enabled || !clientId) {
      return;
    }
    fetchConsentDetails(clientId, scope)
      .then(setDetails)
      .catch((err: Error) => setError(err.message));
  }, [enabled, clientId, scope]);

  if (!enabled) {
    return <NotFound />;
  }

  const go = async (accept: boolean, scopes?: string[]) => {
    if (accept && scopes?.length === 0) {
      setError('There’s nothing your role can let this app do.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { url } = await submitConsent({
        accept,
        oauth_query: oauthQuery,
        ...(accept && scopes ? { scope: scopes.join(' ') } : {}),
      });
      window.location.assign(url);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  let body: React.ReactNode;
  if (!clientId) {
    body = <Text tone="secondary">This link is missing the app that’s asking for access.</Text>;
  } else if (!details || !user) {
    body = error ? (
      <Banner size="md" variant="destructive">
        <Text as="p" size="sm">
          {error}
        </Text>
      </Banner>
    ) : (
      <LoadingIndicator size="md" />
    );
  } else {
    const grantable = details.scopes.flatMap((group) =>
      group.scopes.filter((each) => each.grantable).map((each) => each.scope),
    );
    const m: Model = {
      details,
      siteTitle: site?.site.title ?? 'your site',
      siteIcon: site?.site.icon ?? null,
      siteHost: hostOf(site?.site.url),
      userName: user.name,
      userEmail: user.email,
      redirectHost: hostOf(redirectUri),
      ungrantable: details.scopes.flatMap((group) =>
        group.scopes.filter((each) => !each.grantable).map((each) => each.scope),
      ),
      busy,
      error,
      // Only what the role can grant: the provider would otherwise record the rest as consented
      onApprove: (scopes) => void go(true, scopes ?? grantable),
      onCancel: () => void go(false),
    };
    body =
      variant === 'split' ? (
        <SplitVariant m={m} />
      ) : variant === 'granular' ? (
        <GranularVariant key={clientId} m={m} />
      ) : (
        <CardVariant m={m} />
      );
  }

  return (
    <div
      className="flex min-h-screen w-full items-center justify-center bg-surface-page p-6"
      data-testid="oauth-consent-screen"
    >
      {body}
      <VariantPanel variant={variant} onChange={setVariant} />
    </div>
  );
};

export default ConsentScreen;
