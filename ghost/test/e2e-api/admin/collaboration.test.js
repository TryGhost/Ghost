const assert = require('node:assert/strict');
const { agentProvider, fixtureManager, mockManager } = require('../../utils/e2e-framework');
const { COLLABORATION_FORMAT } = require('@tryghost/kg-card-fields');

const LEXICAL = JSON.stringify({
  root: {
    children: [
      {
        children: [
          {
            detail: 0,
            format: 0,
            mode: 'normal',
            style: '',
            text: 'Stored paragraph',
            type: 'extended-text',
            version: 1,
          },
        ],
        direction: null,
        format: '',
        indent: 0,
        type: 'paragraph',
        version: 1,
      },
    ],
    direction: null,
    format: '',
    indent: 0,
    type: 'root',
    version: 1,
  },
});

describe('Collaboration API', function () {
  let ownerAgent;
  let editorAgent;
  let contributorAgent;
  let integrationAgent;
  let draft;
  let published;

  const ticketRequest = (postId, format = COLLABORATION_FORMAT) => ({
    collaboration: [{ post_id: postId, format }],
  });

  // Agents are created up front: starting one mid-suite resets the booted
  // instance and invalidates the other agents' sessions.
  beforeAll(async function () {
    ownerAgent = await agentProvider.getAdminAPIAgent();
    editorAgent = await agentProvider.getAdminAPIAgent();
    contributorAgent = await agentProvider.getAdminAPIAgent();
    integrationAgent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users', 'integrations');
    await ownerAgent.loginAsOwner();
    await editorAgent.loginAsEditor();
    await contributorAgent.loginAsContributor();
    await integrationAgent.useZapierAdminAPIKey();

    const createPost = async (status) => {
      const { body } = await ownerAgent
        .post('posts/')
        .body({ posts: [{ title: `A ${status} post`, status, lexical: LEXICAL }] })
        .expectStatus(201);
      return body.posts[0];
    };
    draft = await createPost('draft');
    published = await createPost('published');
  });

  afterEach(function () {
    mockManager.restore();
  });

  describe('tickets', function () {
    it('gives each editor of a draft a ticket of their own for the same room', async function () {
      const owner = await ownerAgent
        .post('collaboration/tickets/')
        .body(ticketRequest(draft.id))
        .expectStatus(201);
      const editor = await editorAgent
        .post('collaboration/tickets/')
        .body(ticketRequest(draft.id))
        .expectStatus(201);

      const [ownerTicket] = owner.body.collaboration;
      const [editorTicket] = editor.body.collaboration;
      assert.equal(typeof ownerTicket.ticket, 'string');
      assert.ok(ownerTicket.ticket.length >= 32);
      assert.equal(ownerTicket.expires_in, 30);
      assert.match(ownerTicket.room, new RegExp(`^post\\.${draft.id}\\.`));
      assert.equal(editorTicket.room, ownerTicket.room);
      assert.notEqual(editorTicket.ticket, ownerTicket.ticket);
    });

    it('refuses a user who may not edit the post', async function () {
      await contributorAgent
        .post('collaboration/tickets/')
        .body(ticketRequest(draft.id))
        .expectStatus(403);
    });

    it('refuses an integration, which has no user to edit as', async function () {
      await integrationAgent
        .post('collaboration/tickets/')
        .body(ticketRequest(draft.id))
        .expectStatus(403);
    });

    it('refuses a published post, which opens as it always has', async function () {
      const { body } = await ownerAgent
        .post('collaboration/tickets/')
        .body(ticketRequest(published.id))
        .expectStatus(409);
      assert.equal(body.errors[0].code, 'COLLABORATION_NOT_AVAILABLE');
    });

    it('refuses an editor whose document format differs', async function () {
      const { body } = await ownerAgent
        .post('collaboration/tickets/')
        .body(ticketRequest(draft.id, 'another-format'))
        .expectStatus(409);
      assert.equal(body.errors[0].code, 'COLLABORATION_FORMAT_MISMATCH');
    });

    it('refuses a request that names no post', async function () {
      await ownerAgent
        .post('collaboration/tickets/')
        .body({ collaboration: [{ format: COLLABORATION_FORMAT }] })
        .expectStatus(422);
    });

    it('answers 404 for a post that does not exist', async function () {
      await ownerAgent
        .post('collaboration/tickets/')
        .body(ticketRequest('650000000000000000000000'))
        .expectStatus(404);
    });

    for (const flag of ['editorCollaboration', 'editorCardFields']) {
      it(`is not there while ${flag} is off`, async function () {
        mockManager.mockLabsDisabled(flag);
        await ownerAgent
          .post('collaboration/tickets/')
          .body(ticketRequest(draft.id))
          .expectStatus(404);
      });
    }
  });
});
