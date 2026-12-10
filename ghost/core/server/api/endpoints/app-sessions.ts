import { APP_SLOTS, type AppSlot } from '@tryghost/app-contracts';
import type { Controller, Frame } from '@tryghost/api-framework';
import type { Principal } from '../../auth/principal';
import appInstallations from '../../services/app-installations';

type SessionOptions = {
  id: string;
  context: { principal?: Principal | null };
  [key: string]: unknown;
};

type SessionFrame = Frame<{ options: SessionOptions }>;

type SlotSessionFrame = Frame<{
  options: {
    slot: AppSlot;
    context: { principal?: Principal | null };
    [key: string]: unknown;
  };
}>;

const controller = {
  docName: 'app_sessions',

  // Admin starts a session when it opens an app page. There's no body: the re-check only
  // fetches the approved manifest URL, never one from the request. So this needs the same
  // permission as reading the installation, unlike previewing a URL, which fetches one from
  // the request and needs `add`. A suspended app's session also returns the preview of its
  // pending manifest as stored; approving it still needs `add`. Anyone with `read` can
  // trigger a re-check, which can suspend the app or apply silent changes.
  start: {
    headers: { cacheInvalidate: false },
    options: ['id'],
    validation: { options: { id: { required: true } } },
    permissions: { docName: 'app_installations', method: 'read' },
    query(frame: SessionFrame) {
      return appInstallations.service.startSession(
        frame.options.id,
        frame.options.context.principal ?? null,
      );
    },
  },

  // Admin starts a slot's session when it opens the part of Admin the slot provides, such as
  // the marketplace. There's no body: the site's config names the app. Ghost fills the slot
  // once it boots, but if it couldn't yet, this session fills it, with no review, as the config
  // is the approval. So this takes the same permission as starting any app's session, which
  // only Administrators and the Owner hold.
  startForSlot: {
    headers: { cacheInvalidate: false },
    options: ['slot'],
    validation: { options: { slot: { required: true, values: [...APP_SLOTS] } } },
    permissions: { docName: 'app_installations', method: 'read' },
    query(frame: SlotSessionFrame) {
      return appInstallations.service.startSlotSession(
        frame.options.slot,
        frame.options.context.principal ?? null,
      );
    },
  },
} satisfies Controller<{ start: SessionFrame; startForSlot: SlotSessionFrame }>;

module.exports = controller;
