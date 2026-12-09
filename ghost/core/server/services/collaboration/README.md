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

## Saving

While a room is live it is the only writer of the post's body. Browsers in the
room never send `lexical`; they still save the title and settings through the
posts API.

- The room turns its document back into `lexical` (`readDocument`) and saves it
  through the Post model 2 seconds after the last change, at least every 10
  seconds while changes keep coming, when the last person leaves, and when
  Ghost stops. The model renders `html` and makes revisions by its usual rules,
  attributed to whoever typed last.
- `POST /ghost/api/admin/collaboration/save/` with
  `{collaboration: [{post_id, save_revision}]}` saves now and answers
  `{updated_at}`. It is what an explicit save, a preview and the moment before
  publishing call. It answers 404 when the post has no room.
- Every save carries the `updated_at` the room last saw, so the model's
  collision check refuses it if the post changed underneath. A refused save
  ends the room and writes nothing.
- A room is only saved once its document differs from the one it was built
  with, so opening a post with others doesn't rewrite it.

The room hears about other saves of its post through the `post.edited` event:

| What happened                                        | What the room does                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------- |
| The body was left alone (a title, a setting)         | Takes the new `updated_at` and sends `{type: "post-changed", updated_at}` to the room |
| The body changed, and the save wasn't the room's own | Ends, with reason `post-changed-elsewhere`                                            |
| The post is no longer a draft                        | Ends, with reason `post-not-draft`                                                    |
| The post was deleted                                 | Ends, with reason `post-deleted`                                                      |

After each save of its own the room sends `{type: "saved", updated_at}`.
Browsers use the `updated_at` from these messages as their version of the post
for their next title or settings save.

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

## Trying it by hand

For two people on one site, such as a pull request's preview site.

1. In Settings → Labs → Private features, turn on "Editor card fields in
   document" and "Edit drafts together". Both people reload Ghost Admin.
2. Make a draft with a paragraph, a callout, a toggle, an image with a caption
   and a header card. Both open it.
3. Both type in the body, then in the same callout, then one in the image's
   caption and the other in the header card. Each sees the other's caret, with
   their name, and their text as it is typed.
4. Each presses undo a few times. Only their own text goes.
5. Watch the status line: it reads "Saving…" while typing and "Saved" a couple
   of seconds after. Neither tab shows a conflict banner.
6. Keep typing for more than seven minutes. Nothing jumps; "Reconnecting…" may
   show for a moment when the server or the host cuts the connection.
7. One person turns Wi-Fi off, types a sentence, and turns it on again. The
   other types meanwhile. Both sentences are there for both, once.
8. Both close the tab in the middle of a sentence and open the post again
   within ten minutes. The sentences are there, the content is there once, and
   the post's history has a revision.
9. Both open another existing draft by clicking at the same moment. Its content
   appears once.
10. One changes the title and clicks away from it. The other sees the new title
    a few seconds later, and can then change the excerpt without a conflict.
11. A third person, in a browser with "Edit drafts together" switched off (or
    an API client), saves the post's body. Both tabs show that saved body
    within a few seconds and can go on typing together.
12. One publishes. The other tab reloads the post and is now the ordinary
    editor of a published post: an Update button, and no carets.
13. On a preview site, push a commit while both are typing. After the redeploy
    both tabs load the post again; what was typed up to the last "Saved" is
    there.

Open a published post at any point: it opens as it always has, with no
request to `/collaboration/tickets/`.
