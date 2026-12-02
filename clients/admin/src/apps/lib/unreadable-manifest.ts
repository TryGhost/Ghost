import type {
  AppInstallation,
  AppManifest,
} from '@tryghost/admin-x-framework/api/app-installations';

/**
 * What the Apps screens say about an installed app whose manifest Ghost can no longer read, as
 * when it names a scope that has since been renamed.
 */
export const UNREADABLE_MANIFEST =
  'Ghost can no longer read this app’s details. It won’t open until its developer updates it. You can uninstall it.';

/** An installation, or a preview of one, whose manifest Ghost can read. */
export type Readable<T extends { manifest: AppManifest | null }> = T & { manifest: AppManifest };

export function isReadable<T extends { manifest: AppManifest | null }>(app: T): app is Readable<T> {
  return app.manifest !== null;
}

/** The app's name, or its ID when Ghost can no longer read its manifest. */
export function appName(installation: Pick<AppInstallation, 'app_id' | 'manifest'>): string {
  return installation.manifest?.name ?? installation.app_id;
}
