import {
  isUnconfirmedAppCode,
  type AppFailureCode,
  type ManifestChange,
} from '@tryghost/app-contracts';
import errors from '@tryghost/errors';
import type { GhostLogger } from '@tryghost/logging';
import type { Knex } from 'knex';
import type { AppManifest } from '@tryghost/app-contracts/manifest';
import {
  AppChangesApproved,
  AppInstalled,
  AppUninstalled,
  type OnAppInstallationUpdated,
} from './changes';
import type { RequestContext } from '../../lib/actor';
import {
  alreadyInstalled,
  AppInstallationsRepository,
  retryOnDeadlock,
  type AddedRow,
  type InstallationAccess,
  type LockedInstallation,
  type Revisions,
  type WriteOutcome,
} from './app-installations-repository';
import type { AppInstallationHistoryEntry, Installation, InstallationWithHistory } from './codec';
import { ensureTransaction, transactionOf } from '../../lib/ensure-transaction';
import {
  approvalWrite,
  changesFrom,
  endsSessions,
  installChanges,
  recheckWrite,
  type ManifestWrite,
} from './decide-on-manifest';
import type { FetchIcon } from './fetch-icon';
import { approvalManifestIds, buildHistory } from './history';
import type { IdentityChecker, PinnedIdentity, StartedChallenge } from './identity-check';
import type { LoadedManifest, LoadManifest } from './load-manifest';
import type { AppInstallationStatus } from './schema';
import type { AppTokens } from '../../auth/better-auth/app-tokens';
import type { Principal } from '../../auth/principal';
import type { AppSessionToken } from './serializers';
import { matchesMarketplace, ReplacementManifestId, type MarketplaceConfig } from './marketplace';
import { AppSessionTokens } from './session-tokens';

export type { AppInstallationHistoryEntry } from './codec';
export type { AppSessionToken } from './serializers';

/** What a publisher reviews before installing an app, or before approving changes to one. */
export interface AppInstallationPreview {
  manifest_url: string;
  manifest: AppManifest;
  /**
   * Sent back on confirm. It covers the manifest and its URL, so the install only goes
   * ahead if neither changed since the review.
   */
  digest: string;
  icon_data_url: string | null;
  /**
   * The app's origin, if the site's configuration trusts it so it skipped the challenge.
   * Empty when it answered the challenge.
   */
  trusted_origins: string[];
  /**
   * The site's existing installation of this app, if any, with its approved manifest and
   * the changes the reviewed manifest would make.
   */
  installation: {
    id: string;
    status: AppInstallationStatus;
    /**
     * Sent back on approve. Every change to the installation increments it, so an approval
     * fails if the installation changed after the review.
     */
    revision: number;
    manifest_url: string;
    manifest: AppManifest;
    icon_data_url: string | null;
    /** Field changes by path, then scope changes in the registry's order. */
    changes: ManifestChange[];
  } | null;
}

/**
 * The session is pinned to `installation.session_revision` as it was when the session started,
 * and ends once it changes: on a suspension, an uninstall, a move, any change of scopes, or a
 * re-check that can't confirm the app, but not on a silent change that leaves the scopes alone.
 * Only an active installation gets a token.
 */
export interface AppSession {
  installation: Installation;
  token: AppSessionToken | null;
  /** The pending manifest's review while the installation is suspended, otherwise null. */
  preview: ApprovalPreview | null;
}

/** A preview for an app the site already has, which approving it would change. */
export type ApprovalPreview = AppInstallationPreview & {
  installation: NonNullable<AppInstallationPreview['installation']>;
};

function providerManaged() {
  return new errors.NoPermissionError({ message: 'The site operator manages this app.' });
}

function notFound() {
  return new errors.NotFoundError({ message: 'App installation not found.' });
}

/** The installation doesn't exist or has been uninstalled. */
function notInstalled() {
  return new errors.NotFoundError({
    message: 'This app is not installed.',
    code: 'APP_NOT_INSTALLED' satisfies AppFailureCode,
  });
}

/** The installation has been uninstalled, so there's nothing to approve. */
function uninstalled() {
  return new errors.ConflictError({
    message: 'This app has been uninstalled.',
    code: 'APP_INSTALLATION_UNINSTALLED' satisfies AppFailureCode,
  });
}

/**
 * The app's manifest URL doesn't serve a usable manifest for this app, or one that passes
 * the identity check. The session fails with the failure's own code, which Admin reads to
 * tell an app that's down or broken from one Ghost couldn't confirm. The installation stays
 * active, so the app opens again once the URL serves one.
 */
function unavailable(err: InstanceType<typeof errors.ValidationError>) {
  return new errors.ConflictError({
    message: err.message,
    context: err.context,
    code: err.code ?? 'APP_UNAVAILABLE',
  });
}

/**
 * The pending manifest was stored under an older contract and no longer decodes, so there's
 * nothing to show for review. The app opens again once it serves a different manifest.
 */
function pendingManifestUnreadable() {
  return new errors.ConflictError({
    message: 'Ghost can no longer read the changes this app is waiting for approval of.',
    code: 'APP_UNAVAILABLE' satisfies AppFailureCode,
  });
}

/**
 * The preview of `reviewed` for approval on `current`. The approved manifest shown is the one
 * the changes are compared against, so the review matches the list of changes.
 */
function approvalPreview(
  reviewed: Omit<AppInstallationPreview, 'installation'>,
  current: Installation,
): ApprovalPreview {
  return {
    ...reviewed,
    installation: {
      id: current.id,
      status: current.status,
      revision: current.revision,
      manifest_url: current.manifest_url,
      manifest: current.manifest,
      icon_data_url: current.icon_data_url,
      changes: changesFrom(current, reviewed),
    },
  };
}

/** A loaded manifest that has passed the identity check. */
interface CheckedManifest {
  loaded: LoadedManifest;
  trustedOrigins: string[];
  /** The installation it was checked against, which the preview shows, if there is one. */
  installation: Installation | null;
}

/** The app isn't the one installed: its identity didn't verify, or its URL serves another app. */
function failsIdentity(err: InstanceType<typeof errors.ValidationError>): boolean {
  return isUnconfirmedAppCode(err.code) || err.code === 'APP_MANIFEST_OTHER_APP';
}

/** The reviewed manifest is for a different app than the installed one. */
function forAnotherApp(appId: string) {
  return new errors.ValidationError({
    message: `The reviewed manifest is for ${appId}, not the app that is installed.`,
    code: 'APP_MANIFEST_OTHER_APP' satisfies AppFailureCode,
  });
}

/** The icon the installation shows once `write` is stored. */
function iconCopyKeptBy(
  write: ManifestWrite<AddedRow>,
  current: Installation,
  pending: { id: string; icon_data_url: string | null } | null,
): string | null {
  switch (write.kind) {
    case 'nothing':
      return current.icon_data_url;
    case 'approve_existing':
      return write.manifestId === pending?.id ? pending.icon_data_url : current.icon_data_url;
    case 'add_approved':
    case 'add_pending':
      return write.row.iconDataUrl;
  }
}

export class AppInstallationsService {
  private knex: Knex;
  private getMarketplace: () => MarketplaceConfig | undefined;
  private repository: AppInstallationsRepository;
  private onAppInstallationUpdated: OnAppInstallationUpdated;
  private loadManifest: LoadManifest;
  private identity: IdentityChecker;
  private fetchIcon: FetchIcon;
  private sessionTokens: AppSessionTokens;
  private logging: Pick<GhostLogger, 'error' | 'info'>;
  /** Re-checks in progress, by installation ID. Sessions that start together share one. */
  private rechecking = new Map<string, Promise<Revisions>>();

  constructor({
    knex,
    getMarketplace,
    onAppInstallationUpdated,
    loadManifest,
    identity,
    fetchIcon,
    appTokens,
    logging,
  }: {
    knex: Knex;
    getMarketplace: () => MarketplaceConfig | undefined;
    /** Called with each change a command makes, inside the command's transaction. */
    onAppInstallationUpdated: OnAppInstallationUpdated;
    loadManifest: LoadManifest;
    identity: IdentityChecker;
    fetchIcon: FetchIcon;
    appTokens: AppTokens;
    logging: Pick<GhostLogger, 'error' | 'info'>;
  }) {
    this.knex = knex;
    this.getMarketplace = getMarketplace;
    this.repository = new AppInstallationsRepository(knex);
    this.onAppInstallationUpdated = onAppInstallationUpdated;
    this.loadManifest = loadManifest;
    this.identity = identity;
    this.fetchIcon = fetchIcon;
    this.logging = logging;
    this.sessionTokens = new AppSessionTokens({
      appTokens,
      // A stale replica must never disable the site's shared OAuth client
      // just because the provider moved away from its configured address.
      findInstallation: async (id) => {
        const installation = await this.repository.find(id);
        return installation?.status === 'uninstalled' ? undefined : installation;
      },
      getMarketplace,
      logging,
    });
  }

  /** Lists installed apps, suspended ones included. Uninstalled apps aren't listed. */
  async browse(): Promise<Installation[]> {
    const marketplace = this.getMarketplace();
    return (await this.repository.list()).filter(
      (app) => !app.provider || matchesMarketplace(marketplace, app.manifest),
    );
  }

  get hasMarketplace(): boolean {
    return Boolean(this.getMarketplace()) && this.sessionTokens.available;
  }

  /** No staff session, token or publisher action is needed to apply the operator's config. */
  async provisionMarketplaceInBackground(replaceManifestId?: string): Promise<void> {
    const marketplace = this.getMarketplace();
    if (marketplace && this.sessionTokens.available) {
      if (replaceManifestId !== undefined) {
        const previous = ReplacementManifestId.safeParse(replaceManifestId);
        if (!previous.success) {
          throw new errors.ValidationError({
            message:
              'GHOST_REPLACE_MARKETPLACE_MANIFEST_ID must be a 24-character hexadecimal manifest ID.',
          });
        }
        await this.replaceMarketplace(marketplace, previous.data);
        return;
      }
      await this.ensureMarketplace(marketplace);
    }
  }

  /** Only the operator chooses what to install. The caller supplies no URL or grants. */
  async provisionMarketplace(principal: Principal | null): Promise<Installation> {
    this.sessionTokens.staffSessionFor(principal);
    const marketplace = this.getMarketplace();
    if (!marketplace) {
      throw notFound();
    }

    return this.ensureMarketplace(marketplace, true);
  }

  // Boot can insert. Only Browse can apply a move to a previously unused URL.
  private async ensureMarketplace(
    marketplace: MarketplaceConfig,
    allowMove = false,
  ): Promise<Installation> {
    // Existing providers go through the normal live manifest check when the session opens.
    let current =
      (await this.repository.currentMarketplace()) ??
      (await this.repository.currentInstallationOf(marketplace.appId));
    if (!current) {
      const { loaded, started } = await this.loadMarketplace(marketplace);
      await this.review(loaded, started);
      try {
        current = await this.install({ actor: null }, loaded, this.knex, 'provider_install');
      } catch (error) {
        // current_app_id is unique. Another replica can win the race, but only accept
        // its installation after checking the exact configured identity and source.
        if (!(error instanceof errors.ConflictError) || error.code !== 'APP_ALREADY_INSTALLED') {
          throw error;
        }
        current =
          (await this.repository.currentMarketplace()) ??
          (await this.repository.currentInstallationOf(marketplace.appId));
      }
    }
    if (current && !current.provider) {
      throw new errors.ConflictError({
        message: 'A publisher installed this app before Marketplace was configured.',
        code: 'APP_MARKETPLACE_MANUAL_INSTALL',
      });
    }
    if (!current) {
      throw alreadyInstalled(marketplace.appId);
    }
    if (matchesMarketplace(marketplace, current.manifest)) {
      return current;
    }
    if (
      allowMove &&
      current.app_id === marketplace.appId &&
      current.manifest.identity_key.x === marketplace.publicKey
    ) {
      return this.moveMarketplace(current, marketplace, 'browse');
    }
    this.logging.info(
      `[Apps] Marketplace configuration differs from the installed provider. Current manifest ID: ${current.manifest_id}`,
    );
    throw alreadyInstalled(marketplace.appId);
  }

  private async loadMarketplace(marketplace: MarketplaceConfig) {
    const fetched = await this.load(marketplace.manifestUrl);
    if (!matchesMarketplace(marketplace, fetched.loaded.manifest)) {
      throw new errors.ValidationError({
        message: 'The manifest does not match the configured Marketplace.',
        code: 'APP_IDENTITY_MISMATCH' satisfies AppFailureCode,
      });
    }
    return fetched;
  }

  private async moveMarketplace(
    current: Installation,
    marketplace: MarketplaceConfig,
    source: 'browse' | 'retry' | 'recovery',
  ): Promise<Installation> {
    if (
      source !== 'recovery' &&
      (await this.repository.usedProviderUrl(current.id, marketplace.manifestUrl))
    ) {
      // The history query may already see another replica's completed move.
      const latest = await this.repository.currentMarketplace();
      if (latest?.id === current.id && matchesMarketplace(marketplace, latest.manifest)) {
        return latest;
      }
      this.logging.info(
        `[Apps] Marketplace address already used. Current manifest ID: ${current.manifest_id}`,
      );
      throw alreadyInstalled(marketplace.appId);
    }
    const { loaded, started } = await this.loadMarketplace(marketplace);
    await this.review(loaded, started, current);
    const write = await this.withIconCopy({
      kind: 'add_approved',
      row: {
        loaded,
        source: 'provider_update',
        changes: changesFrom(current, loaded),
        requiresApproval: false,
      },
    });
    const result = await this.knex.transaction((transacting) =>
      this.store(current, write, { transacting }),
    );
    if (result.status !== 'written') {
      const latest = await this.repository.currentMarketplace();
      // Another replica may have completed the same move.
      if (latest?.id === current.id && matchesMarketplace(marketplace, latest.manifest)) {
        return latest;
      }
      // Browse can race a normal update at the old address. Re-verify once, never
      // following a replacement, reversing a move or retrying operator recovery.
      if (
        source === 'browse' &&
        latest?.id === current.id &&
        latest.manifest_url === current.manifest_url &&
        latest.manifest.identity_key.x === marketplace.publicKey
      ) {
        return this.moveMarketplace(latest, marketplace, 'retry');
      }
      throw new errors.ConflictError({
        message: 'Marketplace changed while Ghost was verifying its new address.',
        code: 'APP_INSTALLATION_CHANGED' satisfies AppFailureCode,
      });
    }
    const installed = await this.read(current.id);
    this.logProviderApproval(loaded.manifest, installed.revision);
    await this.sessionTokens.keepClientInStep(current.id);
    return installed;
  }

  // Operator-only recovery. No request parameter or staff action can enter this path.
  // Naming the exact previous manifest makes the instruction single-use across replicas.
  private async replaceMarketplace(marketplace: MarketplaceConfig, previousId: string) {
    const current = await this.repository.currentMarketplace();
    if (
      !current?.provider ||
      current.manifest_id !== previousId ||
      matchesMarketplace(marketplace, current.manifest)
    ) {
      throw alreadyInstalled(marketplace.appId);
    }
    if (
      current.app_id === marketplace.appId &&
      current.manifest.identity_key.x === marketplace.publicKey
    ) {
      await this.moveMarketplace(current, marketplace, 'recovery');
      return;
    }
    const { loaded, started } = await this.loadMarketplace(marketplace);
    const pinned = await this.pinnedIdentityOf(marketplace.appId, loaded.identityKeyThumbprint);
    await this.identity.check(loaded, pinned, started);
    const icon = await this.fetchIcon(loaded.manifest.icon);
    const result = await this.knex.transaction((transacting) =>
      this.repository.whileUnchanged(
        current,
        async () => {
          await this.repository.uninstall(current.id, { transacting });
          return this.repository.insert(loaded, icon, installChanges(loaded), {
            transacting,
            source: 'provider_install',
          });
        },
        { transacting },
      ),
    );
    if (result.status !== 'written') {
      throw alreadyInstalled(marketplace.appId);
    }
    this.logProviderApproval(loaded.manifest, result.value.revision);
    await this.sessionTokens.keepClientInStep(current.id);
    await this.sessionTokens.keepClientInStep(result.value.id);
  }

  // Only validated identifiers and grants belong here. Keep URLs, keys and tokens
  // out of operator logs, and reserve staff actions for actual publisher decisions.
  private logProviderApproval(manifest: AppManifest, revision: number): void {
    this.logging.info(
      `[Apps] Automatically approved Marketplace ${manifest.id} revision ${revision} with scopes ${manifest.scopes.join(', ') || 'none'}`,
    );
  }

  private requireUnreservedId(appId: string): void {
    if (appId === this.getMarketplace()?.appId) {
      throw providerManaged();
    }
  }

  /**
   * Unlike `browse`, this also returns uninstalled apps.
   * That way their details page still works.
   */
  async read(
    id: string,
    { withHistory = false, executor = this.knex }: { withHistory?: boolean; executor?: Knex } = {},
  ): Promise<InstallationWithHistory> {
    const installation: InstallationWithHistory | undefined = await this.repository.find(
      id,
      executor,
    );
    if (
      !installation ||
      (installation.provider && !matchesMarketplace(this.getMarketplace(), installation.manifest))
    ) {
      throw notFound();
    }
    if (withHistory) {
      installation.history = await this.historyOf(id);
    }
    return installation;
  }

  /**
   * What an app token's call is checked against: the installation's status and the scopes of
   * its approved manifest, read on every call. Null for a missing or retired provider. A
   * failure to read it is an error, never a refusal.
   */
  async readAccess(id: string): Promise<InstallationAccess | null> {
    return (await this.repository.findAccess(id, this.getMarketplace())) ?? null;
  }

  /**
   * Fetches and checks an app's manifest, and runs the identity check, for the publisher to
   * review. Stores nothing.
   */
  async preview(manifestUrl: string): Promise<AppInstallationPreview> {
    const { loaded, started } = await this.load(manifestUrl);
    this.requireUnreservedId(loaded.manifest.id);
    return this.previewOf(await this.review(loaded, started));
  }

  /**
   * Installs an app after the publisher has reviewed its manifest, as previewed. Given a
   * transaction as `executor` it joins that transaction; given a plain connection it opens its
   * own.
   */
  async create(
    context: RequestContext,
    { manifestUrl, digest }: { manifestUrl: string; digest: string },
    executor: Knex = this.knex,
  ): Promise<Installation> {
    const { loaded } = await this.fetchReviewed(manifestUrl, digest);
    return this.install(context, loaded, executor, 'install');
  }

  private async install(
    context: RequestContext,
    loaded: LoadedManifest,
    executor: Knex,
    source: 'install' | 'provider_install',
  ): Promise<Installation> {
    const iconDataUrl = await this.fetchIcon(loaded.manifest.icon).catch(async (error: unknown) => {
      // An installed app can't be installed, whatever went wrong with its icon. The insert
      // reports the same when the app is installed after the fetch.
      throw (await this.repository.isInstalled(loaded.manifest.id))
        ? alreadyInstalled(loaded.manifest.id)
        : error;
    });
    const install = () =>
      ensureTransaction(executor, async (transacting) => {
        const installation = await this.repository.insert(
          loaded,
          iconDataUrl,
          installChanges(loaded),
          { transacting, source },
        );
        if (source === 'install') {
          await this.onAppInstallationUpdated(transacting, context, new AppInstalled(installation));
        }
        return installation;
      });
    // A deadlock rolls back the whole transaction, so only one this command opened can be run
    // again. A caller's transaction is the caller's to retry.
    const installation = await (transactionOf(executor) ? install() : retryOnDeadlock(install));
    if (installation.provider) {
      this.logProviderApproval(installation.manifest, installation.revision);
    }
    await this.keepClientInStepOnCommit(executor, installation.id);
    return installation;
  }

  /**
   * Approves a reviewed manifest for an existing installation: pending changes, or the
   * same app at a new manifest URL. The installation keeps its ID and history.
   *
   * `revision` is the installation's revision when the review was shown. If the
   * installation changed since, the approval fails with a new preview, so the publisher
   * reviews again.
   *
   * Approving the manifest that's already approved, with nothing pending, writes and
   * records nothing.
   *
   * Given a transaction as `executor` it joins that transaction; given a plain connection it
   * opens its own.
   */
  async approve(
    context: RequestContext,
    id: string,
    { manifestUrl, digest, revision }: { manifestUrl: string; digest: string; revision: number },
    executor: Knex = this.knex,
  ): Promise<Installation> {
    const current = await this.repository.find(id, executor);
    if (!current) {
      throw notFound();
    }
    // Skip the fetches for an uninstalled app. Anything that changes during them is caught
    // by the revision check when storing.
    if (current.status === 'uninstalled') {
      throw uninstalled();
    }
    if (current.provider) {
      throw providerManaged();
    }
    const checked = await this.fetchReviewed(manifestUrl, digest, current);
    const { loaded } = checked;
    if (current.revision !== revision) {
      throw await this.changedSinceReview(checked, id);
    }

    const write = await this.withIconCopy(
      approvalWrite({ current, pending: await this.pendingManifestOf(current), loaded }),
    ).catch((iconError: unknown) => ({ iconError }));
    const stored = await ensureTransaction(executor, async (transacting) => {
      const outcome = await this.store(current, write, { transacting });
      if (outcome.status === 'written' && outcome.value.manifestId) {
        await this.onAppInstallationUpdated(
          transacting,
          context,
          new AppChangesApproved(current, await this.read(id, { executor: transacting }), {
            id: outcome.value.manifestId,
            name: loaded.manifest.name,
          }),
        );
      }
      return outcome;
    });
    if (stored.status === 'uninstalled') {
      throw uninstalled();
    }
    if (stored.status === 'changed') {
      throw await this.changedSinceReview(checked, id);
    }
    const approved = await this.read(id, { executor });
    await this.keepClientInStepOnCommit(executor, id);
    return approved;
  }

  /**
   * Starts an app session when Admin opens an app page. Re-checks the manifest, then
   * returns the installation, which Admin decides what to show from. An active one comes with
   * an app user token for the staff user, a suspended one with the review of its pending
   * manifest. The re-check is the only fetch, so the review always matches the suspension.
   * Nothing about the session is stored.
   */
  async startSession(id: string, principal: Principal | null): Promise<AppSession> {
    const staff = this.sessionTokens.staffSessionFor(principal);
    let checked = await this.recheck(id);
    for (;;) {
      const installation = await this.read(id);
      // A re-check that suspended the app, or an uninstall, ends its tokens
      await this.sessionTokens.keepClientInStep(id);
      // Uninstalled after the re-check, or during a re-check this session shared.
      if (installation.status === 'uninstalled') {
        throw notInstalled();
      }
      if (installation.status !== 'active') {
        return this.sessionWithoutToken(installation);
      }
      // Its sessions ended since the check, such as by a later check that failed, so the app is
      // checked again. A change that leaves them open starts from the installation as it is now.
      if (installation.session_revision !== checked.session_revision) {
        checked = await this.recheck(id);
        continue;
      }
      // Null when the app was suspended, or its sessions ended, while issuing
      const token = await this.sessionTokens.issue(installation, staff, {
        atSessionRevision: installation.session_revision,
      });
      if (token) {
        return { installation, token, preview: null };
      }
      checked = installation;
    }
  }

  private async sessionWithoutToken(installation: Installation): Promise<AppSession> {
    const preview =
      installation.status === 'suspended' ? await this.pendingPreviewOf(installation) : null;
    return { installation, token: null, preview };
  }

  /**
   * A fresh app user token for a session started at `sessionRevision`; see
   * `AppSessionTokens.renew`.
   */
  createToken(
    id: string,
    sessionRevision: number,
    principal: Principal | null,
  ): Promise<AppSessionToken> {
    return this.sessionTokens.renew(id, sessionRevision, principal);
  }

  /**
   * Uninstalls an app. The row is kept as a record of what was installed.
   *
   * Uninstalling an app that's already uninstalled does nothing, so a repeated request
   * doesn't add a second entry to the history.
   *
   * Given a transaction as `executor` it joins that transaction, which mustn't have made a
   * plain read yet; given a plain connection it opens its own.
   */
  async uninstall(context: RequestContext, id: string, executor: Knex = this.knex): Promise<void> {
    await ensureTransaction(executor, async (transacting) => {
      // Before any plain read, which would fix the snapshot and miss a manifest applied meanwhile.
      await this.repository.lock(id, { transacting });
      const installation = await this.read(id, { executor: transacting });

      // An existing manual installation with a colliding ID remains removable.
      if (installation.provider) {
        throw providerManaged();
      }
      if (await this.repository.uninstall(id, { transacting })) {
        await this.onAppInstallationUpdated(
          transacting,
          context,
          new AppUninstalled(installation, await this.read(id, { executor: transacting })),
        );
      }
    });
    await this.keepClientInStepOnCommit(executor, id);
  }

  /**
   * Brings the installation's OAuth client in step with a change once it's committed. A
   * transaction this command opened has committed by now; a caller's commits later, so the
   * client follows when it does, and stays as it was if the caller rolls back.
   */
  private async keepClientInStepOnCommit(executor: Knex, id: string) {
    const transaction = transactionOf(executor);
    if (!transaction) {
      await this.sessionTokens.keepClientInStep(id);
      return;
    }
    transaction.executionPromise.then(
      () => this.sessionTokens.keepClientInStep(id),
      // Rolled back: nothing changed
      () => {},
    );
  }

  private async historyOf(id: string): Promise<AppInstallationHistoryEntry[]> {
    const { manifests, actions } = await this.repository.historyRows(id);
    return buildHistory(
      manifests,
      actions,
      await this.repository.loadManifestContents(approvalManifestIds(actions)),
    );
  }

  /**
   * What the site holds manifests signed with an identity key to: that key, and the backend
   * keys replaced on any installation of the app signed with it.
   */
  private async pinnedIdentityOf(
    appId: string,
    identityKeyThumbprint: string,
  ): Promise<PinnedIdentity> {
    return {
      identityKeyThumbprint,
      retiredBackendKeys: await this.repository.retiredBackendKeysOf(appId, identityKeyThumbprint),
    };
  }

  /**
   * Loads a manifest with its origin's challenge already on the way, so the two requests
   * run together rather than one after the other.
   */
  private async load(
    manifestUrl: string,
  ): Promise<{ loaded: LoadedManifest; started: StartedChallenge }> {
    const started = this.identity.challenge(manifestUrl);
    return { loaded: await this.loadManifest(manifestUrl), started };
  }

  /**
   * Runs the identity check on a manifest a publisher is to review, against `installation`,
   * or else the site's installation of that app, if it has one. Without one, a manifest
   * signed with the same key as an ended installation still can't name a backend key it
   * replaced, so uninstalling and installing again can't bring a retired key back.
   */
  private async review(
    loaded: LoadedManifest,
    started: StartedChallenge,
    installation?: Installation,
  ): Promise<CheckedManifest> {
    const current =
      installation ?? (await this.repository.currentInstallationOf(loaded.manifest.id)) ?? null;
    const pinned = await this.pinnedIdentityOf(
      loaded.manifest.id,
      current?.identity_key_thumbprint ?? loaded.identityKeyThumbprint,
    );
    const { trustedOrigins } = await this.identity.check(loaded, pinned, started);
    return { loaded, trustedOrigins, installation: current };
  }

  /**
   * Shows the icon approving would store. A reused row shows its stored copy without a
   * fetch, so the review works even if the icon URL stopped loading. The digest doesn't
   * cover the icon, so confirming fetches it again.
   */
  private async previewOf({
    loaded,
    trustedOrigins,
    installation: current,
  }: CheckedManifest): Promise<AppInstallationPreview> {
    const reviewed = {
      manifest_url: loaded.manifestUrl,
      manifest: loaded.manifest,
      digest: loaded.digest,
      trusted_origins: trustedOrigins,
    };
    if (!current) {
      return {
        ...reviewed,
        icon_data_url: await this.fetchIcon(loaded.manifest.icon),
        installation: null,
      };
    }

    const pending = await this.pendingManifestOf(current);
    const write = await this.withIconCopy(approvalWrite({ current, pending, loaded }));
    const iconDataUrl = iconCopyKeptBy(write, current, pending);
    return approvalPreview({ ...reviewed, icon_data_url: iconDataUrl }, current);
  }

  /**
   * The review of a suspended installation's pending manifest, with its changes from the
   * approved manifest as an approval would find them.
   */
  private async pendingPreviewOf(suspended: Installation): Promise<ApprovalPreview> {
    const pendingId = suspended.pending_manifest_id;
    // Manifest rows never change, so this is the pending manifest as the installation was read.
    const pending = pendingId ? await this.repository.findPendingManifest(pendingId) : undefined;
    if (!pending) {
      throw pendingManifestUnreadable();
    }
    const reviewed = {
      manifest_url: pending.manifest_url,
      manifest: pending.manifest,
      digest: pending.digest,
      icon_data_url: pending.icon_data_url,
      trusted_origins: this.identity.trustedOriginsOf(pending.manifest_url),
    };
    return approvalPreview(reviewed, suspended);
  }

  /**
   * Fetches the icon for a write that adds a row, before the transaction opens so it never
   * waits on the app. Other writes skip the fetch, so a stored copy never changes.
   */
  private async withIconCopy(write: ManifestWrite): Promise<ManifestWrite<AddedRow>> {
    switch (write.kind) {
      case 'nothing':
      case 'approve_existing':
        return write;
      case 'add_approved':
      case 'add_pending': {
        const iconDataUrl = await this.fetchIcon(write.row.loaded.manifest.icon);
        return { kind: write.kind, row: { ...write.row, iconDataUrl } };
      }
    }
  }

  /**
   * Fetches the manifest again, runs the identity check again, and checks its digest
   * matches the one the publisher reviewed. For an existing installation, the manifest must
   * be for its app, and is checked against its pinned keys. If the digest doesn't match,
   * the error carries a new preview so they can review the new version.
   */
  private async fetchReviewed(
    manifestUrl: string,
    digest: string,
    installation?: Installation,
  ): Promise<CheckedManifest> {
    const { loaded, started } = await this.load(manifestUrl);
    this.requireUnreservedId(loaded.manifest.id);
    if (installation && loaded.manifest.id !== installation.app_id) {
      throw forAnotherApp(loaded.manifest.id);
    }
    const checked = await this.review(loaded, started, installation);
    if (loaded.digest !== digest) {
      throw new errors.ConflictError({
        message: 'The app changed while it was being reviewed.',
        code: 'APP_MANIFEST_CHANGED' satisfies AppFailureCode,
        errorDetails: await this.previewOf(checked),
      });
    }
    return checked;
  }

  /**
   * The installation changed since the review, so the error carries a new preview of it as
   * it is now, unless it has been uninstalled and there's nothing left to review.
   */
  private async changedSinceReview(checked: CheckedManifest, id: string) {
    const installation = await this.currentInstallation(id);
    if (!installation) {
      return uninstalled();
    }
    return new errors.ConflictError({
      message: 'The installation changed while the app was being reviewed.',
      code: 'APP_INSTALLATION_CHANGED' satisfies AppFailureCode,
      errorDetails: await this.previewOf({ ...checked, installation }),
    });
  }

  /** The pending manifest's ID, digest and icon copy, or null if nothing is pending. */
  private async pendingManifestOf(installation: Installation) {
    const id = installation.pending_manifest_id;
    if (id === null) {
      return null;
    }
    const pending = await this.repository.findDigestAndIcon(id);
    return pending ? { id, ...pending } : null;
  }

  /**
   * Applies a write planned from `current`, unless the installation changed since, or with
   * `sessions`, its sessions ended since. Returns the newly approved or pending manifest's ID,
   * or null for `nothing`, with the revisions the write left. Throws the error of an
   * icon fetch that failed, but only once the installation is known to be unchanged.
   */
  private store(
    current: Installation,
    write: ManifestWrite<AddedRow> | { iconError: unknown },
    { transacting, sessions = false }: { transacting: Knex.Transaction; sessions?: boolean },
  ): Promise<WriteOutcome<{ manifestId: string | null; revisions: Revisions }>> {
    return this.repository.whileUnchanged(
      current,
      async (locked) => ({
        manifestId: await this.writeManifest(current, write, locked),
        revisions: await locked.revisions(),
      }),
      { transacting, sessions },
    );
  }

  private async writeManifest(
    current: Installation,
    write: ManifestWrite<AddedRow> | { iconError: unknown },
    locked: LockedInstallation,
  ): Promise<string | null> {
    // Thrown under the lock, so an uninstall or change during the icon fetch wins.
    if ('iconError' in write) {
      throw write.iconError;
    }
    switch (write.kind) {
      case 'nothing':
        return null;
      case 'approve_existing':
        // The approved manifest again, or the pending one of a suspended installation
        await locked.activate(write.manifestId, {
          endsSessions: current.status !== 'active' || write.manifestId !== current.manifest_id,
        });
        return write.manifestId;
      case 'add_approved': {
        const added = await locked.addManifest(write.row);
        await locked.activate(added, { endsSessions: endsSessions(current, write.row.loaded) });
        return added;
      }
      case 'add_pending': {
        const added = await locked.addManifest(write.row);
        await locked.suspend(added);
        return added;
      }
      default: {
        const _exhaustive: never = write;
        throw new errors.InternalServerError({
          message: `Unhandled manifest write: ${JSON.stringify(_exhaustive)}`,
        });
      }
    }
  }

  private recheck(id: string): Promise<Revisions> {
    const inFlight = this.rechecking.get(id);
    if (inFlight) {
      return inFlight;
    }
    const run = this.recheckOnce(id).finally(() => this.rechecking.delete(id));
    this.rechecking.set(id, run);
    return run;
  }

  /**
   * Fetches the app's manifest again from its approved manifest URL and stores what
   * changed. Silent changes are applied. Changes that need approval become the pending
   * manifest, which suspends the app. No person made these changes, so nothing goes into
   * the staff history; the manifest rows record them.
   *
   * If the manifest can't be loaded, fails the identity check, or is for a different app,
   * the app is broken or its URL now serves someone else. The session then fails instead of
   * running the approved manifest, with the failure's own code. So does an icon that can't be
   * loaded when a new row needs storing, even for a silent change; a re-check that stores
   * nothing doesn't fetch it. When Ghost can't confirm the app is the one installed, or the
   * manifest is for a different app, the re-check also ends the sessions already open; any
   * other failure leaves them running. The challenge goes out with the manifest fetch, so a
   * session start waits for one round trip to the app, not two.
   *
   * Everything is looked up by installation ID, never app ID, so a re-check that started
   * before an uninstall can't bring that installation back or change a newer installation
   * of the same app. If the installation changed while the manifest was loading, the
   * re-check stores nothing, because the loaded manifest may be older than that change. A
   * failed identity check still holds while the installation keeps the URL and identity that
   * were checked.
   *
   * Returns the revisions the check holds for: the ones it left the installation at, or the
   * ones it started from when the installation changed meanwhile. A session start compares
   * them with the installation it issues for.
   */
  private async recheckOnce(id: string): Promise<Revisions> {
    const before = await this.currentInstallation(id);
    if (!before) {
      throw notInstalled();
    }

    let write: ManifestWrite<AddedRow>;
    try {
      // The retired keys are read while the manifest loads.
      const [fetched, pinned] = await Promise.all([
        this.load(before.manifest_url),
        this.pinnedIdentityOf(before.app_id, before.identity_key_thumbprint),
      ]);
      const { loaded } = fetched;
      if (loaded.manifest.id !== before.app_id) {
        throw new errors.ValidationError({
          message: `${before.manifest_url} now serves ${loaded.manifest.id}.`,
          code: 'APP_MANIFEST_OTHER_APP' satisfies AppFailureCode,
        });
      }
      await this.identity.check(loaded, pinned, fetched.started);
      const plan = recheckWrite({
        current: before,
        pending: await this.pendingManifestOf(before),
        loaded,
      });
      // Only a provider with matching config can reach this point. The normal recheck
      // already verified the signed ID, URL, pinned key and backend challenge.
      if (before.provider && (plan.kind === 'add_pending' || plan.kind === 'add_approved')) {
        write = await this.withIconCopy({
          kind: 'add_approved',
          row: { ...plan.row, source: 'provider_update', requiresApproval: false },
        });
      } else {
        write = await this.withIconCopy(plan);
      }
    } catch (err) {
      // A ValidationError means the app served something that can't be used. Anything else
      // is a fault in Ghost, which fails the session as it is.
      if (!(err instanceof errors.ValidationError)) {
        throw err;
      }
      if (failsIdentity(err)) {
        await this.endSessionsWhileChecked(before, err);
      }
      await this.unavailableUnlessChanged(before, err);
      return before;
    }

    const stored = await this.knex.transaction((transacting) =>
      this.store(before, write, { transacting, sessions: true }),
    );
    if (stored.status === 'uninstalled') {
      throw notInstalled();
    }
    if (stored.status === 'written') {
      if (before.provider && write.kind === 'add_approved') {
        this.logProviderApproval(write.row.loaded.manifest, stored.value.revisions.revision);
      }
      return stored.value.revisions;
    }
    return before;
  }

  /**
   * Ends the open sessions of an app that failed its identity check, and fails the session with
   * the check's code, while the installation is active with the URL and identity that were
   * checked. A change to anything else, such as a new description, leaves the failure standing.
   * It stays active, so the next session start checks the app again. A failure to end the
   * sessions is logged, and the session still fails.
   */
  private async endSessionsWhileChecked(
    before: Installation,
    err: InstanceType<typeof errors.ValidationError>,
  ): Promise<void> {
    if (before.status !== 'active') {
      return;
    }
    let ended: WriteOutcome<void>;
    try {
      ended = await retryOnDeadlock(() =>
        this.knex.transaction((transacting) =>
          this.repository.whileChecked(before, (locked) => locked.endSessions(), {
            transacting,
          }),
        ),
      );
    } catch (failure) {
      this.logging.error(failure);
      throw unavailable(err);
    }
    if (ended.status === 'written') {
      await this.sessionTokens.keepClientInStep(before.id);
      throw unavailable(err);
    }
  }

  /** The installation, unless it doesn't exist or has been uninstalled. */
  private async currentInstallation(id: string): Promise<Installation | undefined> {
    const installation = await this.repository.find(id);
    if (
      installation?.provider &&
      !matchesMarketplace(this.getMarketplace(), installation.manifest)
    ) {
      return undefined;
    }
    return installation?.status === 'uninstalled' ? undefined : installation;
  }

  /**
   * Fails the session with why the manifest couldn't be used in the error's context, which
   * the request log records. If the installation changed while the manifest was loading, it
   * may no longer use that URL, so the session returns the installation as it is instead.
   */
  private async unavailableUnlessChanged(
    before: Installation,
    err: InstanceType<typeof errors.ValidationError>,
  ): Promise<void> {
    const current = await this.currentInstallation(before.id);
    if (!current) {
      throw notInstalled();
    }
    if (current.revision !== before.revision) {
      return;
    }
    throw unavailable(err);
  }
}
