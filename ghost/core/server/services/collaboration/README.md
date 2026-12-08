# Collaboration

Lets several staff users edit one draft at the same time. It is behind the
private `editorCollaboration` labs flag, which also needs `editorCardFields`.

## Terms

- A **room** is the shared document of one post: a Yjs document held in this
  process, which every browser editing the post is connected to.
- A room has a **generation**: a random id made each time the room is built
  from the database. A browser's copy of the document belongs to one
  generation. A document rebuilt from the stored post doesn't merge with copies
  of an older one (every block would appear twice), so when a room ends its
  browsers throw their copies away and load the new one.
- A **ticket** lets one user into one room, once, within 30 seconds of being
  issued.

## How a browser joins

1. `POST /ghost/api/admin/collaboration/tickets/` with
   `{collaboration: [{post_id, format}]}`. This is an ordinary Admin API
   request: session, rate limit, and `edit` permission on the post. It answers
   `{ticket, room, expires_in}`.
2. The browser opens a WebSocket to `/ghost/api/admin/collaboration/ws/` and
   sends the ticket as its Hocuspocus token for the document named `room`.
3. The first connection to a room builds the document from the post's stored
   `lexical` (`seedDocument` in `@tryghost/kg-card-fields`). Every browser
   receives that document; none of them fills it.

The WebSocket handshake never reaches Express, so nothing authenticates it but
the ticket. It also has to come from Ghost Admin's origin.

## What is refused, and how

| Case                                                | Answer                                                |
| --------------------------------------------------- | ----------------------------------------------------- |
| Either flag off                                     | Ticket endpoint: 404. Handshake: 404.                 |
| No user (an integration key)                        | Ticket endpoint: 403.                                 |
| User may not edit the post                          | Ticket endpoint: 403.                                 |
| Post is not a draft, or has no `lexical`            | Ticket endpoint: 409 `COLLABORATION_NOT_AVAILABLE`.   |
| Browser's document format differs from the server's | Ticket endpoint: 409 `COLLABORATION_FORMAT_MISMATCH`. |
| Handshake from another origin, or with no `Origin`  | 403.                                                  |
| Ticket unknown, used, expired, or for another room  | Hocuspocus refusal `invalid-ticket`.                  |
| Ticket for a generation that has ended              | Refusal `room-ended`.                                 |
| User already has 8 sockets open                     | Refusal `too-many-connections`.                       |
| A message over 2 MiB                                | The socket is closed (1009).                          |

## Lifetimes

- A socket is closed after 6 minutes (close code 4001). The browser connects
  again with a new ticket, which is the only point at which the session and the
  user's role are checked again. Hosts that cut long connections themselves
  (Cloud Run does at 7 minutes) have the same effect.
- A room is kept for 10 minutes after its last socket closes, so that people
  whose connection dropped come back to the same generation.
- When a room ends, its sockets are closed with code 4002 after a
  `{type: "room-ended", reason}` message to the room.

## Files

- `collaboration-service.ts`: rooms, generations, the WebSocket endpoint and the
  Hocuspocus hooks.
- `tickets.ts`: the ticket store.
- `../../lib/yjs-libraries.mjs`: loads Yjs, Hocuspocus and crossws as ES modules. Yjs
  breaks when a process loads two copies, and its CommonJS and ES module builds
  count as two; Lexical's Yjs binding is an ES module, so everything uses that
  copy.

Everything is held in memory, in one process. A restart ends every room.
