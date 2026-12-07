const assert = require('node:assert/strict');
const sinon = require('sinon');
const testUtils = require('../../../../../../../utils');
const urlService = require('../../../../../../../../core/server/services/url');
const urlUtils = require('../../../../../../../../core/shared/url-utils').default;
const urlUtil = require('../../../../../../../../core/server/api/endpoints/utils/serializers/output/utils/url');

describe('Unit: endpoints/utils/serializers/output/utils/url', function () {
  let getUrlForResourceStub;

  beforeEach(function () {
    getUrlForResourceStub = sinon
      .stub(urlService, 'getUrlForResource')
      .returns('getUrlForResource');
    sinon.stub(urlUtils, 'urlFor').returns('urlFor');
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('forPost', function () {
    let pageModel;

    beforeEach(function () {
      pageModel = (data) => {
        return Object.assign(data, { toJSON: sinon.stub().returns(data) });
      };
    });

    it('passes a posts resource (with id and slug) to the URL service', function () {
      const post = pageModel(
        testUtils.DataGenerator.forKnex.createPost({
          id: 'id1',
          mobiledoc: '{}',
          html: 'html',
        }),
      );

      urlUtil.forPost(post.id, post, { options: {} });

      assert(Object.hasOwn(post, 'url'));
      sinon.assert.callCount(getUrlForResourceStub, 1);
      const [resource, options] = getUrlForResourceStub.firstCall.args;
      assert.equal(resource.type, 'posts');
      assert.equal(resource.id, 'id1');
      assert.equal(resource.slug, post.slug);
      assert.deepEqual(options, { absolute: true });
    });

    it('passes the producing endpoint and fetch shape for the degrade report', function () {
      const post = pageModel(
        testUtils.DataGenerator.forKnex.createPost({ id: 'id1', mobiledoc: '{}', html: 'html' }),
      );

      urlUtil.forPost(post.id, post, {
        options: { withRelated: ['tags'], columns: ['url'] },
        forcedUrlRelations: ['tags'],
        apiType: 'admin',
        docName: 'posts',
        method: 'read',
      });

      const [, options] = getUrlForResourceStub.firstCall.args;
      assert.deepEqual(options.serializerContext, {
        apiType: 'admin',
        docName: 'posts',
        method: 'read',
        withRelated: ['tags'],
        columns: ['url'],
        forcedUrlRelations: ['tags'],
      });
    });

    it('still passes id when attrs has been stripped (e.g. fields=url)', function () {
      // Content API request like `?fields=url` runs jsonModel through a
      // serializer that strips every attribute except `url`. The mapper
      // calls forPost(model.id, jsonModel, frame) — id is on the model,
      // not on attrs. Regression: a previous spread `{...attrs, type}`
      // sent id-less resources.
      const stripped = {};

      urlUtil.forPost('post-id', stripped, { options: {} });

      sinon.assert.calledOnce(getUrlForResourceStub);
      const [resource] = getUrlForResourceStub.firstCall.args;
      assert.equal(resource.id, 'post-id');
      assert.equal(resource.type, 'posts');
    });

    it('routes pages through the pages router type when the mapper passes type=pages', function () {
      // The pages mapper delegates to the posts mapper, which derives
      // the router type from the model (which is reliable even under
      // `?fields=url`) and passes it explicitly to forPost. Regression:
      // a previous version derived the type from `attrs.type` directly,
      // which silently fell back to 'posts' when fields stripped the
      // type column.
      const stripped = {};

      urlUtil.forPost('page-id', stripped, { options: {} }, 'pages');

      sinon.assert.calledOnce(getUrlForResourceStub);
      const [resource] = getUrlForResourceStub.firstCall.args;
      assert.equal(resource.id, 'page-id');
      assert.equal(resource.type, 'pages');
    });

    it('skips url generation when columns excludes url', function () {
      // A `?fields=id,title` request strips attrs to those columns, so
      // the resource would reach the URL service without the fields it
      // needs (status for the base filter, tags/authors for filtered
      // routers) and be reported as thin on every such request. The URL
      // was computed only to be deleted below anyway, so don't compute
      // it at all (forUser/forTag already guard like this).
      const stripped = { id: 'post-id', title: 'Title' };

      const attrs = urlUtil.forPost('post-id', stripped, { options: { columns: ['id', 'title'] } });

      sinon.assert.notCalled(getUrlForResourceStub);
      assert.equal(Object.hasOwn(attrs, 'url'), false);
    });

    it('generates url when columns includes url', function () {
      const stripped = { id: 'post-id', status: 'published' };

      const attrs = urlUtil.forPost('post-id', stripped, { options: { columns: ['id', 'url'] } });

      sinon.assert.calledOnce(getUrlForResourceStub);
      assert.equal(attrs.url, 'getUrlForResource');
    });

    describe('a post the URL service answers with /404/', function () {
      beforeEach(function () {
        getUrlForResourceStub.returns('http://my-site.com/404/');
        urlUtils.urlFor.callsFake((options) => `http://my-site.com${options.relativeUrl}`);
      });

      it('points an unpublished post at its preview page', function () {
        const attrs = urlUtil.forPost(
          'post-id',
          { status: 'draft', uuid: 'post-uuid' },
          { options: {} },
        );

        assert.equal(attrs.url, 'http://my-site.com/p/post-uuid/');
      });

      it('points a sent email-only post at its email page', function () {
        const attrs = urlUtil.forPost(
          'post-id',
          { status: 'sent', uuid: 'post-uuid', posts_meta: { email_only: true } },
          { options: {} },
        );

        assert.equal(attrs.url, 'http://my-site.com/email/post-uuid/');
      });

      it('points an unsent email-only post at its preview page', function () {
        const attrs = urlUtil.forPost(
          'post-id',
          { status: 'scheduled', uuid: 'post-uuid', posts_meta: { email_only: true } },
          { options: {} },
        );

        assert.equal(attrs.url, 'http://my-site.com/p/post-uuid/');
      });

      it('keeps /404/ for a published post', function () {
        const attrs = urlUtil.forPost(
          'post-id',
          { status: 'published', uuid: 'post-uuid' },
          { options: {} },
        );

        assert.equal(attrs.url, 'http://my-site.com/404/');
      });

      it('gives Content API output the same URL', function () {
        const attrs = urlUtil.forPost(
          'post-id',
          { status: 'draft', uuid: 'post-uuid' },
          { options: {}, apiType: 'content' },
        );

        assert.equal(attrs.url, 'http://my-site.com/p/post-uuid/');
      });
    });

    it('defaults to posts when no type is passed', function () {
      // Other callers of forPost (comments mapper, activity-feed-events)
      // pass post records and rely on the default.
      const stripped = {};

      urlUtil.forPost('post-id', stripped, { options: {} });

      sinon.assert.calledOnce(getUrlForResourceStub);
      const [resource] = getUrlForResourceStub.firstCall.args;
      assert.equal(resource.id, 'post-id');
      assert.equal(resource.type, 'posts');
    });
  });

  describe('forTag', function () {
    it('passes a tags resource to the URL service when url is requested', function () {
      const tag = { id: 'tag1', slug: 'food', name: 'Food' };

      urlUtil.forTag(tag.id, tag, {});

      assert.equal(tag.url, 'getUrlForResource');
      sinon.assert.calledOnce(getUrlForResourceStub);
      const [resource, options] = getUrlForResourceStub.firstCall.args;
      assert.equal(resource.type, 'tags');
      assert.equal(resource.id, 'tag1');
      assert.equal(resource.slug, 'food');
      assert.deepEqual(options, { absolute: true });
    });

    it('skips url generation when columns excludes url', function () {
      const tag = { id: 'tag1', slug: 'food' };

      urlUtil.forTag(tag.id, tag, { columns: ['id', 'slug'] });

      assert.equal(tag.url, undefined);
      sinon.assert.notCalled(getUrlForResourceStub);
    });
  });

  describe('forUser', function () {
    it('passes an authors resource to the URL service when url is requested', function () {
      const user = { id: 'user1', slug: 'jane', name: 'Jane' };

      urlUtil.forUser(user.id, user, {});

      assert.equal(user.url, 'getUrlForResource');
      sinon.assert.calledOnce(getUrlForResourceStub);
      const [resource, options] = getUrlForResourceStub.firstCall.args;
      assert.equal(resource.type, 'authors');
      assert.equal(resource.id, 'user1');
      assert.equal(resource.slug, 'jane');
      assert.deepEqual(options, { absolute: true });
    });

    it('skips url generation when columns excludes url', function () {
      const user = { id: 'user1', slug: 'jane' };

      urlUtil.forUser(user.id, user, { columns: ['id', 'slug'] });

      assert.equal(user.url, undefined);
      sinon.assert.notCalled(getUrlForResourceStub);
    });
  });
});
