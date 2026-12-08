import assert from 'node:assert/strict';
import { COLLABORATION_FORMAT } from '@tryghost/kg-card-fields';
import { CLOSE_CODES } from '../../../../../core/server/services/collaboration/collaboration-service';
import { TicketStore } from '../../../../../core/server/services/collaboration/tickets';
import { ADMIN_ORIGIN, createHarness, firstParagraphText, until, wait } from './harness';

type Harness = Awaited<ReturnType<typeof createHarness>>;

describe('Collaboration service', function () {
  let harness: Harness;

  async function start(options: Parameters<typeof createHarness>[0] = {}) {
    harness = await createHarness(options);
    harness.addPost('post-1');
    return harness;
  }

  afterEach(async function () {
    await harness?.close();
  });

  describe('tickets', function () {
    it('gives every editor of a post the same room', async function () {
      const { ticketFor } = await start();
      const one = await ticketFor('post-1', 'user-1');
      const two = await ticketFor('post-1', 'user-2');
      assert.equal(one.room, two.room);
      assert.notEqual(one.ticket, two.ticket);
      assert.equal(one.expires_in, 30);
    });

    it('refuses an editor whose document format differs, with a conflict', async function () {
      const { service } = await start();
      await assert.rejects(
        service.issueTicket({ userId: 'user-1', postId: 'post-1', format: 'old' }),
        { statusCode: 409, code: 'COLLABORATION_FORMAT_MISMATCH' },
      );
      assert.equal(service.roomCount, 0);
    });

    it('refuses a post that does not exist', async function () {
      const { ticketFor } = await start();
      await assert.rejects(ticketFor('missing'), { statusCode: 404 });
    });

    for (const status of ['published', 'scheduled', 'sent']) {
      it(`refuses a ${status} post, which opens as it always has`, async function () {
        const { ticketFor, addPost, service } = await start();
        addPost('post-2', { status });
        await assert.rejects(ticketFor('post-2'), {
          statusCode: 409,
          code: 'COLLABORATION_NOT_AVAILABLE',
        });
        assert.equal(service.roomCount, 0);
      });
    }

    it('refuses a post with no lexical body', async function () {
      const { ticketFor, addPost } = await start();
      addPost('post-2', { lexical: null });
      await assert.rejects(ticketFor('post-2'), { statusCode: 409 });
    });

    it('works once, for a short time, for the room it was issued for', function () {
      let now = 1000;
      const tickets = new TicketStore({ ttlMs: 30_000, now: () => now });

      const used = tickets.issue({ userId: 'user-1', room: 'room-a' });
      assert.deepEqual(tickets.redeem(used, 'room-a'), { userId: 'user-1', room: 'room-a' });
      assert.equal(tickets.redeem(used, 'room-a'), null);

      const wrongRoom = tickets.issue({ userId: 'user-1', room: 'room-a' });
      assert.equal(tickets.redeem(wrongRoom, 'room-b'), null);
      // showing it at the wrong door used it up
      assert.equal(tickets.redeem(wrongRoom, 'room-a'), null);

      const late = tickets.issue({ userId: 'user-1', room: 'room-a' });
      now += 30_000;
      assert.equal(tickets.redeem(late, 'room-a'), null);

      assert.equal(tickets.redeem('made-up', 'room-a'), null);
    });
  });

  describe('the socket', function () {
    it('answers 404 while collaboration is switched off', async function () {
      let enabled = false;
      const { handshake } = await start({ enabled: () => enabled });
      assert.equal(await handshake({ Origin: ADMIN_ORIGIN }), 404);
      enabled = true;
      assert.equal(await handshake({ Origin: ADMIN_ORIGIN }), 101);
    });

    it('refuses a handshake from another origin, or from none', async function () {
      const { handshake } = await start();
      assert.equal(await handshake({ Origin: 'https://evil.example' }), 403);
      assert.equal(await handshake({}), 403);
      // the same host on another scheme is another origin
      assert.equal(await handshake({ Origin: ADMIN_ORIGIN.replace('http:', 'https:') }), 403);
    });

    it('lets nobody into a room without a ticket for it', async function () {
      const { connect, ticketFor, addPost } = await start();
      addPost('post-2');
      const { room, ticket } = await ticketFor('post-1');
      const other = await ticketFor('post-2');

      const noTicket = connect({ room, getToken: async () => '' });
      const madeUp = connect({ room, getToken: async () => 'made-up' });
      const wrongRoom = connect({ room, getToken: async () => other.ticket });
      await until(() => [noTicket, madeUp, wrongRoom].every((c) => c.refusals.length > 0));
      for (const client of [noTicket, madeUp, wrongRoom]) {
        assert.equal(client.refusals[0], 'invalid-ticket');
        assert.equal(client.syncedCount, 0);
        assert.equal(client.doc.store.clients.size, 0, 'nothing of the post reached this client');
      }

      // a ticket gets one socket in
      const first = connect({ room, getToken: async () => ticket });
      await until(() => first.syncedCount === 1);
      const second = connect({ room, getToken: async () => ticket });
      await until(() => second.refusals.length > 0);
      assert.equal(second.refusals[0], 'invalid-ticket');
    });

    it('refuses a ticket that has expired', async function () {
      const { connect, ticketFor } = await start({ limits: { ticketTtlMs: 20 } });
      const { room, ticket } = await ticketFor('post-1');
      await wait(40);
      const client = connect({ room, getToken: async () => ticket });
      await until(() => client.refusals.length > 0);
      assert.equal(client.refusals[0], 'invalid-ticket');
    });

    it('limits how many sockets one user has open', async function () {
      const { join, connect, ticketFor } = await start({ limits: { maxSocketsPerUser: 2 } });
      await join('post-1', 'user-1');
      await join('post-1', 'user-1');
      const { room, ticket } = await ticketFor('post-1', 'user-1');
      const third = connect({ room, getToken: async () => ticket });
      await until(() => third.refusals.length > 0);
      assert.equal(third.refusals[0], 'too-many-connections');

      // someone else is not affected
      const other = await join('post-1', 'user-2');
      assert.equal(other.syncedCount, 1);
    });

    it('closes a socket that sends more than the size limit', async function () {
      const { join } = await start({ limits: { maxPayloadBytes: 2048 } });
      const client = await join('post-1');
      client.type('x'.repeat(10_000));
      await until(() => client.closes.length > 0);
      // 1009: message too big
      assert.equal(client.closes[0].code, 1009);
    });

    it('closes a socket at its maximum age, and the editor comes back with a new ticket', async function () {
      const { join, seedCount } = await start({ limits: { maxSocketAgeMs: 150 } });
      const client = await join('post-1');
      await until(() => client.closes.length > 0);
      assert.equal(client.closes[0].code, CLOSE_CODES.reauthenticate);
      await until(() => client.syncedCount === 2);
      assert.equal(seedCount(), 1);
    });

    it('keeps post content out of the logs', async function () {
      const { join, logging, service } = await start();
      const client = await join('post-1');
      client.type('secret words ');
      await wait(50);
      service.endRoom('post-1', 'test');
      const logged = JSON.stringify(
        [logging.info, logging.warn, logging.error].flatMap((stub) => stub.args),
      );
      assert.doesNotMatch(logged, /secret words|Stored paragraph|Stored callout/);
    });
  });

  describe('a room', function () {
    it('is built from the stored post, once, however many people open it together', async function () {
      const { join, seedCount } = await start();
      const [one, two, three] = await Promise.all([
        join('post-1', 'user-1'),
        join('post-1', 'user-2'),
        join('post-1', 'user-3'),
      ]);
      assert.equal(seedCount(), 1);
      for (const client of [one, two, three]) {
        const saved = client.read() as { root: { children: Array<Record<string, unknown>> } };
        assert.equal(saved.root.children.length, 2, 'the content is there once');
        assert.equal(firstParagraphText(saved), 'Stored paragraph');
        assert.match(String(saved.root.children[1].calloutText), /Stored callout/);
      }
    });

    it('carries what one person types to the others', async function () {
      const { join } = await start();
      const one = await join('post-1', 'user-1');
      const two = await join('post-1', 'user-2');
      one.type('One. ');
      await until(() => firstParagraphText(two.read()) === 'One. Stored paragraph');
      two.type('Two. ');
      await until(() => firstParagraphText(one.read()) === 'Two. One. Stored paragraph');
    });

    it('survives every socket being cut, with what each person typed meanwhile', async function () {
      const { join, cutSockets, seedCount, service } = await start();
      const one = await join('post-1', 'user-1');
      const two = await join('post-1', 'user-2');
      const room = service.roomNameFor('post-1');

      cutSockets();
      await until(() => one.closes.length > 0 && two.closes.length > 0);
      one.type('Offline one. ');
      two.type('Offline two. ');

      await until(() => one.syncedCount === 2 && two.syncedCount === 2);
      await until(() => JSON.stringify(one.read()) === JSON.stringify(two.read()));
      const text = firstParagraphText(one.read());
      assert.match(text, /Offline one\. /);
      assert.match(text, /Offline two\. /);
      assert.match(text, /Stored paragraph$/);

      // the same generation: built once, so nothing is doubled
      assert.equal(service.roomNameFor('post-1'), room);
      assert.equal(seedCount(), 1);
      assert.equal((one.read() as { root: { children: unknown[] } }).root.children.length, 2);
    });

    it('is kept after the last person leaves, and dropped when nobody comes back in time', async function () {
      const { join, service, seedCount, ticketFor } = await start({ limits: { lingerMs: 300 } });
      const one = await join('post-1');
      const room = service.roomNameFor('post-1');
      one.type('Kept. ');
      await wait(30);
      one.provider.destroy();
      one.socket.destroy();

      // within the linger: the same generation, with what was typed, and no rebuild
      await wait(100);
      const back = await join('post-1');
      assert.equal(service.roomNameFor('post-1'), room);
      assert.equal(firstParagraphText(back.read()), 'Kept. Stored paragraph');
      assert.equal(seedCount(), 1);

      // coming back restarted the wait; leaving again and staying away ends the room
      back.provider.destroy();
      back.socket.destroy();
      await until(() => service.roomCount === 0, 2000);
      const next = await ticketFor('post-1');
      assert.notEqual(next.room, room);
    });

    it('that has ended tells its editors, closes their sockets and lets nobody back in', async function () {
      const { join, connect, ticketFor, service } = await start();
      const one = await join('post-1', 'user-1');
      const two = await join('post-1', 'user-2');
      const oldRoom = service.roomNameFor('post-1') as string;
      const staleTicket = await ticketFor('post-1', 'user-3');

      service.endRoom('post-1', 'post-changed-elsewhere');

      await until(() => one.closes.length > 0 && two.closes.length > 0);
      for (const client of [one, two]) {
        assert.deepEqual(client.messages.at(-1), {
          type: 'room-ended',
          reason: 'post-changed-elsewhere',
        });
        assert.equal(client.closes[0].code, CLOSE_CODES.roomEnded);
      }

      // a ticket issued for the old generation no longer opens anything
      const late = connect({ room: oldRoom, getToken: async () => staleTicket.ticket });
      await until(() => late.refusals.length > 0);
      assert.equal(late.refusals[0], 'room-ended');

      // the next visit starts a new generation from the database
      const fresh = await ticketFor('post-1');
      assert.notEqual(fresh.room, oldRoom);
    });

    it('is not built for a post that stopped being a draft after the ticket was issued', async function () {
      const { connect, ticketFor, posts, seedCount } = await start();
      const { room, ticket } = await ticketFor('post-1');
      posts.get('post-1')!.status = 'published';
      const client = connect({ room, getToken: async () => ticket });
      await until(() => client.closes.length > 0 || client.refusals.length > 0);
      assert.equal(client.syncedCount, 0);
      assert.equal(seedCount(), 0);
    });

    it('closes every socket when Ghost stops', async function () {
      const { join, service } = await start();
      const client = await join('post-1');
      service.closeSockets();
      await until(() => client.closes.length > 0);
      assert.equal(client.closes[0].code, CLOSE_CODES.serviceRestart);
    });
  });

  it('shares the document format the editor package names', async function () {
    const { service } = await start();
    assert.equal(service.format, COLLABORATION_FORMAT);
  });
});
