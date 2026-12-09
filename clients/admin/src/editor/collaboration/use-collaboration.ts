import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { JSONError } from '@tryghost/admin-x-framework/errors';
import { apiUrl } from '@tryghost/admin-x-framework/helpers';
import { useFeatureFlag, useFetchApi } from '@tryghost/admin-x-framework/hooks';
import { EDITOR_REQUEST_OPTIONS } from '@/editor/request-options';
import { fetchKoenigLexical } from '@/utils/fetch-koenig-lexical';

/**
 * Editing a draft together with other staff users.
 *
 * With the `editorCollaboration` flag on, the body of a draft is a document
 * shared through Ghost: every editor of the post is connected to the same room,
 * and the server, not any browser, loads and saves the body. This hook gets the
 * editor into the post's room and tells the rest of the editor screen what the
 * room says.
 *
 * A room has generations. When the server ends one (the body was written from
 * outside the room, the post was published, Ghost restarted), this editor's copy
 * of the document can't join the next, so the post is loaded again and the editor
 * starts over in the new room, or as today's editor when the post can no longer
 * be shared.
 */

/** What a person's caret is drawn in, in other people's editors. */
const CURSOR_COLOURS = [
  '#e11d48',
  '#c026d3',
  '#7c3aed',
  '#2563eb',
  '#0891b2',
  '#059669',
  '#ca8a04',
  '#ea580c',
];

/** One colour per person, the same in everyone's editor. */
export function cursorColourFor(userId: string): string {
  let hash = 0;
  for (const character of userId) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return CURSOR_COLOURS[hash % CURSOR_COLOURS.length];
}

/** What Koenig reports about its connection; see MultiplayerEvent in koenig-lexical. */
type MultiplayerEvent =
  | { type: 'status'; status: 'connecting' | 'connected' | 'disconnected' }
  | { type: 'synced' }
  | { type: 'unsynced'; changes: number }
  | { type: 'message'; payload: string }
  | { type: 'refused'; reason: string }
  | { type: 'closed'; code: number; reason: string };

/** The room's close code for "this generation has ended". */
const ROOM_ENDED_CODE = 4002;

/** What the editor component needs to join a room. */
export interface KoenigCollaboration {
  endpoint: string;
  room: string;
  getTicket: () => Promise<string>;
  username: string;
  cursorColor: string;
  onEvent: (event: MultiplayerEvent) => void;
}

/**
 * - `off`: the post is edited as it always was.
 * - `joining`: asking for a room; the editor isn't shown yet.
 * - `joined`: the editor is in a room.
 * - `outdated`: this copy of Ghost Admin is older or newer than the one the
 *   others use, so it can't share their document. Reloading Admin fixes it.
 */
export type CollaborationPhase = 'off' | 'joining' | 'joined' | 'outdated';

/** How the shared body stands, for the status line. */
export type CollaborationStatus = 'saved' | 'saving' | 'reconnecting';

export interface CollaborationHandle {
  phase: CollaborationPhase;
  /** What to mount the editor with; `'joining'` while there is nothing to mount yet. */
  editor: KoenigCollaboration | 'joining' | null;
  status: CollaborationStatus | null;
  /**
   * Has the room save now, and answers with the post's version afterwards. Null
   * when there is no room to save.
   */
  saveNow: () => Promise<string | null>;
}

export interface UseCollaborationOptions {
  /** The post, when the editor was opened on one that exists. */
  postId: string | undefined;
  postType: 'post' | 'page';
  /** Whether the post was a draft when the editor opened. */
  isDraft: boolean;
  currentUser: { id: string; name: string } | undefined;
  /** The room saved the post, or saw it saved, and it now has this version. */
  onVersion: (updatedAt: string, change: 'body' | 'other') => void;
  /** The room ended: load the post again. Resolves once it has been. */
  onRoomEnded: () => Promise<unknown>;
}

interface TicketResponse {
  collaboration: Array<{ ticket: string; room: string; expires_in: number }>;
}

const errorCode = (error: unknown): string | undefined =>
  error instanceof JSONError ? (error.data?.errors?.[0]?.code ?? undefined) : undefined;

export function useCollaboration({
  postId,
  postType,
  isDraft,
  currentUser,
  onVersion,
  onRoomEnded,
}: UseCollaborationOptions): CollaborationHandle {
  // Read once per editor open, as the lease flag is: a flag reaching an open tab
  // must not change how that tab saves.
  const collaborationFlag = useFeatureFlag('editorCollaboration', {
    requestOptions: EDITOR_REQUEST_OPTIONS,
  });
  const cardFieldsFlag = useFeatureFlag('editorCardFields', {
    requestOptions: EDITOR_REQUEST_OPTIONS,
  });
  const [armed] = useState(
    collaborationFlag && cardFieldsFlag && postType === 'post' && isDraft && Boolean(postId),
  );

  const fetchApi = useFetchApi();
  const [phase, setPhase] = useState<CollaborationPhase>(armed ? 'joining' : 'off');
  const [room, setRoom] = useState<string | null>(null);
  const [connected, setConnected] = useState(true);
  const [unsaved, setUnsaved] = useState(false);

  const handlers = useRef({ onVersion, onRoomEnded });
  useEffect(() => {
    handlers.current = { onVersion, onRoomEnded };
  });

  // The ticket that came with the room, for the editor's first connection
  const firstTicket = useRef<string | null>(null);
  const currentRoom = useRef<string | null>(null);
  const unsynced = useRef(0);
  const restarting = useRef(false);

  const requestTicket = useCallback(async () => {
    const koenig = (await fetchKoenigLexical()) as { COLLABORATION_FORMAT: string };
    const response = await fetchApi<TicketResponse>(apiUrl('/collaboration/tickets/'), {
      ...EDITOR_REQUEST_OPTIONS,
      method: 'POST',
      body: JSON.stringify({
        collaboration: [{ post_id: postId, format: koenig.COLLABORATION_FORMAT }],
      }),
    });
    return response.collaboration[0];
  }, [fetchApi, postId]);

  type Ticket = TicketResponse['collaboration'][number];

  const entered = useCallback(({ ticket, room: joinedRoom }: Ticket) => {
    firstTicket.current = ticket;
    currentRoom.current = joinedRoom;
    unsynced.current = 0;
    setUnsaved(false);
    setConnected(true);
    setRoom(joinedRoom);
    setPhase('joined');
  }, []);

  const turnedAway = useCallback((error: unknown) => {
    currentRoom.current = null;
    setRoom(null);
    // Anything but a format mismatch means the post can't be shared now (it isn't
    // a draft any more, the flag went off on the server, the request failed), and
    // it opens as it always has.
    setPhase(errorCode(error) === 'COLLABORATION_FORMAT_MISMATCH' ? 'outdated' : 'off');
  }, []);

  const join = useCallback(
    () => requestTicket().then(entered, turnedAway),
    [entered, requestTicket, turnedAway],
  );

  useEffect(() => {
    if (!armed) {
      return;
    }
    let isCurrent = true;
    requestTicket().then(
      (ticket) => {
        if (isCurrent) {
          entered(ticket);
        }
      },
      (error: unknown) => {
        if (isCurrent) {
          turnedAway(error);
        }
      },
    );
    return () => {
      isCurrent = false;
    };
    // once per editor open
  }, []);

  const restart = useCallback(async () => {
    if (restarting.current) {
      return;
    }
    restarting.current = true;
    currentRoom.current = null;
    // the editor comes down before the post is replaced under it
    setPhase('joining');
    setRoom(null);
    try {
      await handlers.current.onRoomEnded();
      await join();
    } finally {
      restarting.current = false;
    }
  }, [join]);

  const getTicket = useCallback(async () => {
    if (firstTicket.current) {
      const ticket = firstTicket.current;
      firstTicket.current = null;
      return ticket;
    }
    const next = await requestTicket();
    if (next.room !== currentRoom.current) {
      // the post has a new generation, which this editor's document can't join
      void restart();
      throw new Error('The room has been replaced');
    }
    return next.ticket;
  }, [requestTicket, restart]);

  const onEvent = useCallback(
    (event: MultiplayerEvent) => {
      switch (event.type) {
        case 'status':
          if (event.status !== 'connecting') {
            setConnected(event.status === 'connected');
          }
          break;
        case 'unsynced':
          unsynced.current = event.changes;
          if (event.changes > 0) {
            setUnsaved(true);
          }
          break;
        case 'message': {
          const message = JSON.parse(event.payload) as {
            type: string;
            updated_at?: string;
          };
          if (message.type === 'saved' && message.updated_at) {
            handlers.current.onVersion(message.updated_at, 'body');
            if (unsynced.current === 0) {
              setUnsaved(false);
            }
          } else if (message.type === 'post-changed' && message.updated_at) {
            handlers.current.onVersion(message.updated_at, 'other');
          } else if (message.type === 'room-ended') {
            void restart();
          }
          break;
        }
        case 'refused':
          if (event.reason === 'room-ended') {
            void restart();
          }
          break;
        case 'closed':
          if (event.code === ROOM_ENDED_CODE) {
            void restart();
          }
          break;
        default:
          break;
      }
    },
    [restart],
  );

  const saveNow = useCallback(async () => {
    if (!currentRoom.current) {
      return null;
    }
    try {
      const response = await fetchApi<{ collaboration: Array<{ updated_at: string }> }>(
        apiUrl('/collaboration/save/'),
        {
          ...EDITOR_REQUEST_OPTIONS,
          method: 'POST',
          body: JSON.stringify({ collaboration: [{ post_id: postId }] }),
        },
      );
      return response.collaboration[0].updated_at;
    } catch {
      // no room to save, or one that has just ended: the caller goes on with the
      // version it holds, and the server's collision check has the last word
      return null;
    }
  }, [fetchApi, postId]);

  const editor = useMemo<KoenigCollaboration | 'joining' | null>(() => {
    if (phase === 'joining') {
      return 'joining';
    }
    if (phase !== 'joined' || !room || !currentUser) {
      return null;
    }
    return {
      endpoint: apiUrl('/collaboration/ws/').replace(/^http/, 'ws'),
      room,
      getTicket,
      username: currentUser.name,
      cursorColor: cursorColourFor(currentUser.id),
      onEvent,
    };
  }, [phase, room, currentUser, getTicket, onEvent]);

  let status: CollaborationStatus | null = null;
  if (phase === 'joined') {
    status = connected ? (unsaved ? 'saving' : 'saved') : 'reconnecting';
  }

  return { phase, editor, status, saveNow };
}
