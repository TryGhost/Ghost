import assert from 'node:assert/strict';
import { z } from 'zod';
import { pages } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');

type Agent = {
  get(path: string): any;
  post(path: string): any;
  put(path: string): any;
  loginAsOwner(): Promise<void>;
};

// Page records are strict objects, so parsing a response fails on any page field missing from the
// record
const query = (include?: readonly string[], formats: readonly string[] = pages.FORMATS) =>
  `?formats=${formats.join(',')}${include ? `&include=${include.join(',')}` : ''}`;

describe('Page fields in Admin API responses', function () {
  let agent: Agent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('posts');
    await agent.loginAsOwner();
  });

  for (const include of [undefined, ...pages.INCLUDES.map((name) => [name]), [...pages.INCLUDES]]) {
    const named = include ? ` with ${include}` : '';

    it(`returns pages as their record declares${named}`, async function () {
      const { body } = await agent.get(`pages/${query(include)}&limit=all`).expectStatus(200);

      assert(body.pages.length > 1);
      pages.responsesFor({ include }).browse.parse(body);
    });

    it(`returns a page as its record declares${named}`, async function () {
      const { body: browsed } = await agent.get('pages/?limit=1').expectStatus(200);
      const { body } = await agent
        .get(`pages/${browsed.pages[0].id}/${query(include)}`)
        .expectStatus(200);

      pages.responsesFor({ include }).read.parse(body);
    });
  }

  for (const format of pages.FORMATS) {
    it(`returns pages with the ${format} format as their record declares`, async function () {
      const { body } = await agent.get(`pages/${query(undefined, [format])}`).expectStatus(200);

      assert(body.pages.some((page: object) => Object.hasOwn(page, format)));
      pages.responses.browse.parse(body);
    });
  }

  it('returns an added, an edited and a copied page as their record declares', async function () {
    const { body: added } = await agent
      .post('pages/')
      .body({ pages: [{ title: 'A page', show_title_and_feature_image: false }] })
      .expectStatus(201);
    const [{ id, updated_at: updatedAt }] = added.pages;
    const { body: edited } = await agent
      .put(`pages/${id}/`)
      .body({ pages: [{ title: 'Edited', updated_at: updatedAt }] })
      .expectStatus(200);
    const { body: copied } = await agent.post(`pages/${id}/copy/`).expectStatus(201);

    pages.responses.add.parse(added);
    pages.responses.edit.parse(edited);
    pages.responses.copy.parse(copied);
  });

  it('returns the search index of pages with fields from the page record', async function () {
    const { body } = await agent.get('search-index/pages/').expectStatus(200);

    assert(body.pages.length > 0);
    z.strictObject({ pages: z.array(pages.record.partial()) }).parse(body);
  });
});
