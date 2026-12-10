import type {
  AppInstallation,
  AppInstallationPreview,
  AppManifest,
  ApprovalPreview,
} from '@tryghost/admin-x-framework/api/app-installations';
import {
  type AppFrameFlags,
  type AppFramePageKind,
  appFramePage,
  failFrameOrigin,
  fakeAdminEndpoint,
  fakeFrameOrigin,
} from '@test-utils/acceptance';
import { type BootOverrides, composeConfigBootOverrides } from '@test-utils/acceptance/boot';

export const MANIFEST_URL = 'https://podcast.example.com/ghost-app.json';
export const APP_PAGE_URL = 'https://podcast.example.com/admin';
export const APP_ORIGIN = 'https://podcast.example.com';
export const labs = { apps: true };

export const manifest = (overrides: Partial<AppManifest> = {}): AppManifest => ({
  id: 'com.example.podcast',
  name: 'Podcast',
  description: 'Publish episodes and embed players.',
  author: { name: 'Example Audio', url: 'https://example.com/' },
  accent_color: '#ff5500',
  icon: { name: 'audio-lines' },
  surfaces: [{ type: 'admin_page', url: 'https://podcast.example.com/admin' }],
  scopes: [],
  manifest_url: 'https://podcast.example.com/ghost-app.json',
  identity_key: { kty: 'OKP', crv: 'Ed25519', x: 'xQcVt_FXHEk7Uv4dKhUL2nR5DwwsLVW4pu2il-5sX_s' },
  backend_key: { kty: 'OKP', crv: 'Ed25519', x: 'H7aU67-okztSJD3-0znkVDiCU-izOI3I851CZX8XDyk' },
  development: false,
  ...overrides,
});

export const ICON_URL = 'https://podcast.example.com/icon.svg';
const ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M2 2h20v20H2z"></path></svg>';
/** The copy of an app's icon that Ghost stores. */
export const ICON_DATA_URL = `data:image/svg+xml;base64,${btoa(ICON_SVG)}`;

/** The source of every image in `container`, whether an `<img>` or an SVG `<image>`. */
export const imageSources = (container: Element) =>
  [...container.querySelectorAll('img, image')].map(
    (image) => image.getAttribute('src') ?? image.getAttribute('href'),
  );

export const installation = (overrides: Partial<AppInstallation> = {}): AppInstallation => ({
  id: 'installation-1',
  app_id: 'com.example.podcast',
  status: 'active',
  slot: null,
  revision: 0,
  manifest_url: MANIFEST_URL,
  manifest: manifest(),
  icon_data_url: null,
  created_at: '2026-10-01T10:00:00.000Z',
  updated_at: '2026-10-01T10:00:00.000Z',
  ...overrides,
});

export function fakeInstallations(initial: AppInstallation[] = []) {
  let installed = initial;
  fakeAdminEndpoint('GET', '/apps/installations/', () => ({ app_installations: installed }));
  return {
    set: (next: AppInstallation[]) => {
      installed = next;
    },
  };
}

export const readPath = (id: string) => new RegExp(`^/apps/installations/${id}/(\\?|$)`);

/**
 * Fakes the app's page at its own URL, which its frame loads. By default the page is built on the
 * SDK (see `appFramePage`), and `flags` adjust its behaviour. `kind: 'raw'` gives a page that uses
 * the bridge without the SDK, for `callHostRaw`. `html` replaces the page entirely.
 */
export async function fakeAppFrame({
  html,
  flags,
  kind,
}: { html?: string; flags?: AppFrameFlags; kind?: AppFramePageKind } = {}) {
  await fakeFrameOrigin(APP_PAGE_URL, html ?? (await appFramePage(flags, kind)));
}

/** An app whose server can't be reached: its frame gets no response. */
export function failAppFrame() {
  return failFrameOrigin(APP_PAGE_URL);
}

const sessionsPath = (id: string) => `/apps/installations/${id}/sessions/`;

/** The token Ghost issues with an active installation's session. */
export const SESSION_TOKEN = {
  access_token: 'ghost_app_session',
  expires_in: 3600,
};

/**
 * The preview a session of the suspended installation `suspended` carries: by default, the app
 * renamed to Podcasts.
 */
export const pendingPreview = (
  suspended: AppInstallation,
  overrides: Partial<ApprovalPreview> = {},
): ApprovalPreview => ({
  manifest_url: suspended.manifest_url,
  manifest: manifest({ name: 'Podcasts' }),
  digest: 'digest-2',
  icon_data_url: null,
  trusted_origins: [],
  installation: {
    id: suspended.id,
    status: suspended.status,
    revision: suspended.revision,
    manifest_url: suspended.manifest_url,
    manifest: suspended.manifest,
    icon_data_url: suspended.icon_data_url,
    changes: [{ kind: 'field', path: 'name', requires_approval: true }],
  },
  ...overrides,
});

/** A session's installation and preview. Its token follows from the installation's status. */
type FakeSession = { installation: AppInstallation; preview: ApprovalPreview | null };

/** A session, or just its installation, which gets the default preview when it's suspended. */
type SessionAnswer = AppInstallation | FakeSession;

const sessionOf = (answer: SessionAnswer) => {
  const session: FakeSession =
    'installation' in answer
      ? answer
      : {
          installation: answer,
          preview: answer.status === 'suspended' ? pendingPreview(answer) : null,
        };
  return { ...session, token: session.installation.status === 'active' ? SESSION_TOKEN : null };
};

/**
 * Fakes starting a session of the installation `id`. Ghost responds with `answer`: the session, or
 * just its installation, whose revision the session is pinned to, or a `Response` such as an error.
 * `set` changes the response for later sessions.
 */
export function fakeSessionStart(id: string, answer: SessionAnswer | Response) {
  let next: () => SessionAnswer | Response = () => answer;
  const capture = fakeAdminEndpoint('POST', sessionsPath(id), () => {
    const current = next();
    // A body can only be read once, so each request gets its own copy of a `Response`.
    return current instanceof Response ? current.clone() : { app_sessions: [sessionOf(current)] };
  });
  return Object.assign(capture, {
    set: (nextAnswer: SessionAnswer | Response) => {
      next = () => nextAnswer;
    },
    /** Answers each later request with what `answer` returns when it arrives. */
    setAnswer: (nextAnswer: () => SessionAnswer | Response) => {
      next = nextAnswer;
    },
  });
}

/**
 * Fakes the app's page as Admin opens it: the session it starts, the installation it reads to
 * detect when the session ends, and the page it frames (options as for `fakeAppFrame`). `set`
 * changes the session for later starts, and its installation for later reads.
 */
export async function fakeAppPage(
  read: SessionAnswer,
  { html, flags, kind }: { html?: string; flags?: AppFrameFlags; kind?: AppFramePageKind } = {},
) {
  let current = sessionOf(read).installation;
  const sessionsApi = fakeSessionStart(current.id, read);
  const readApi = fakeAdminEndpoint('GET', readPath(current.id), () => ({
    app_installations: [current],
  }));
  await fakeAppFrame({ html, flags, kind });
  return {
    sessionsApi,
    readApi,
    set: (next: SessionAnswer) => {
      current = sessionOf(next).installation;
      sessionsApi.set(next);
    },
  };
}

const MARKETPLACE_SESSIONS_PATH = '/apps/slots/marketplace/sessions/';

/**
 * The boot overrides for a site whose config sets up a marketplace, so Admin has Browse. Without
 * them, a site has none.
 */
export const withMarketplace = (boot?: BootOverrides): BootOverrides =>
  composeConfigBootOverrides({ marketplaceIsConfigured: true }, boot);

/** The marketplace's installation, filling the site's `marketplace` slot. */
export const marketplaceInstallation = () =>
  installation({
    id: 'marketplace',
    slot: 'marketplace',
    app_id: 'org.example.marketplace',
    manifest: manifest({ id: 'org.example.marketplace', name: 'Marketplace' }),
  });

/**
 * Fakes the marketplace at Browse, the installation `marketplace`: Ghost starts an active session
 * of it, and its page is framed as an app's is.
 */
export async function fakeMarketplace(marketplace: AppInstallation) {
  fakeAdminEndpoint('GET', readPath(marketplace.id), () => ({
    app_installations: [marketplace],
  }));
  await fakeAppFrame();
  return fakeAdminEndpoint('POST', MARKETPLACE_SESSIONS_PATH, () => ({
    app_sessions: [sessionOf(marketplace)],
  }));
}

/** The review Ghost returns for the app at `MANIFEST_URL`: by default, its first installation. */
export const preview = (
  overrides: Partial<AppInstallationPreview> = {},
): AppInstallationPreview => ({
  manifest_url: MANIFEST_URL,
  manifest: manifest(),
  digest: 'digest-1',
  trusted_origins: [],
  icon_data_url: null,
  installation: null,
  ...overrides,
});

/** Fakes Ghost's review of an app, as the install link and the approval page fetch it. */
export const fakePreview = (response: Parameters<typeof fakeAdminEndpoint>[2]) =>
  fakeAdminEndpoint('POST', '/apps/installations/preview/', response);

export const previewResponse = (body: AppInstallationPreview) => ({
  app_installation_previews: [body],
});
