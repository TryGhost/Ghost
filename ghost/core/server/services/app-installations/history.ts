import type { ManifestChange } from '@tryghost/app-contracts';
import { movedBetween, type AppManifest } from '@tryghost/app-contracts/manifest';
import { z } from 'zod';
import type { ActionVerb } from '../../lib/action-log/kinds';
import type { AppInstallationHistoryEntry, HistoryActor } from './codec';
import type { AppInstallationManifestSource } from './schema';

export interface HistoryManifest {
  id: string;
  /** What differs from the manifest approved when the row was added, as stored with it. */
  changes: ManifestChange[];
  source: z.infer<typeof AppInstallationManifestSource>;
  requires_approval: boolean;
  created_at: Date;
}

export interface HistoryAction {
  id: string;
  event: string;
  actor: HistoryActor;
  /** JSON text, not yet parsed. */
  context: string | null;
  created_at: Date;
}

const ApprovalContext = z.object({
  from_manifest_id: z.string(),
  to_manifest_id: z.string(),
});

/** What an approval's action is stored with, which this history reads back. */
export type ApprovalContext = z.infer<typeof ApprovalContext>;

interface Approval {
  action: HistoryAction;
  from: string;
  to: string;
}

type Entry = AppInstallationHistoryEntry;

/**
 * `manifestContents` holds the manifests before and after each approval, by id. They're only
 * used to tell whether an approval moved the app. What each entry changed is the changes stored
 * with its manifest row: an install's are what it granted, a suspension's are what waits for
 * approval, and an approval's are the approved row's.
 */
export function buildHistory(
  manifests: HistoryManifest[],
  actions: HistoryAction[],
  manifestContents: Map<string, AppManifest>,
): AppInstallationHistoryEntry[] {
  const changesOf = new Map(manifests.map(({ id, changes }) => [id, changes]));
  const withChanges = (entry: Entry, changes: ManifestChange[] | undefined): Entry =>
    changes?.length ? { ...entry, changes } : entry;
  return newestFirst([
    ...installOf(manifests, actions).map(({ entry, source }) =>
      withChanges(entry, changesOf.get(source)),
    ),
    ...updatesSuspensionsAndResumesOf(manifests).map((entry) =>
      withChanges(entry, changesOf.get(entry.id)),
    ),
    // Approving what was already approved changes nothing.
    ...approvalsIn(actions).map((approval) =>
      withChanges(
        approvalEntry(approval, manifestContents),
        approval.from === approval.to ? [] : changesOf.get(approval.to),
      ),
    ),
    ...uninstallsIn(actions),
  ]);
}

/** The ids of the manifests before and after each approval. */
export function approvalManifestIds(actions: HistoryAction[]): string[] {
  return [...new Set(approvalsIn(actions).flatMap(({ from, to }) => [from, to]))];
}

/** The install entry, with the id of the manifest row it comes from. */
function installOf(
  manifests: HistoryManifest[],
  actions: HistoryAction[],
): { entry: Entry; source: string }[] {
  const installed = manifests.find(
    ({ source }) => source === 'install' || source === 'provider_install',
  );
  if (!installed) {
    return [];
  }
  const recorded = actions.find(withEvent('installed'));
  return [
    {
      entry: {
        id: recorded?.id ?? installed.id,
        event: 'installed',
        actor: recorded?.actor ?? null,
        created_at: installed.created_at,
      },
      source: installed.id,
    },
  ];
}

/**
 * Entries for changes the re-check made, one per manifest row: applied a newer manifest
 * (`updated`), suspended the app for approval (`suspended`), or lifted a suspension
 * (`resumed`).
 */
function updatesSuspensionsAndResumesOf(manifests: HistoryManifest[]): Entry[] {
  return manifests
    .filter(
      ({ source }) => source === 'update' || source === 'resume' || source === 'provider_update',
    )
    .map((manifest) => ({
      id: manifest.id,
      event:
        manifest.source === 'resume'
          ? 'resumed'
          : manifest.requires_approval
            ? 'suspended'
            : 'updated',
      actor: null,
      created_at: manifest.created_at,
    }));
}

function approvalEntry({ action, from, to }: Approval, contents: Map<string, AppManifest>): Entry {
  const before = contents.get(from);
  const after = contents.get(to);
  const move = before && after ? movedBetween(before, after) : null;
  return {
    id: action.id,
    event: 'changes_approved',
    actor: action.actor,
    created_at: action.created_at,
    ...(move ? { moved_to: move.to } : {}),
  };
}

function uninstallsIn(actions: HistoryAction[]): Entry[] {
  return actions.filter(withEvent('uninstalled')).map((action) => ({
    id: action.id,
    event: 'uninstalled',
    actor: action.actor,
    created_at: action.created_at,
  }));
}

function approvalsIn(actions: HistoryAction[]): Approval[] {
  return actions.filter(withEvent('changes_approved')).map((action) => {
    const context = ApprovalContext.parse(JSON.parse(action.context ?? 'null'));
    return {
      action,
      from: context.from_manifest_id,
      to: context.to_manifest_id,
    };
  });
}

/**
 * Timestamps only go down to the second, so ties are broken by id.
 * ObjectIds increase over time, so a higher id is newer.
 */
function newestFirst(entries: Entry[]): Entry[] {
  return entries.sort(
    (a, b) =>
      b.created_at.getTime() - a.created_at.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
}

const withEvent = (event: ActionVerb<'app_installation'>) => (action: HistoryAction) =>
  action.event === event;
