const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const sinon = require('sinon');

const urlUtils = require('../../../../../core/shared/url-utils').default;
const config = require('../../../../../core/shared/config');
const tiersService = require('../../../../../core/server/services/tiers').default;
const membersService = require('../../../../../core/server/services/members');
const membersMiddleware = require('../../../../../core/server/services/members/middleware');
const models = require('../../../../../core/server/models');

describe('Members Service Middleware', function () {
  describe('createSessionFromMagicLink', function () {
    let oldSSR;
    let oldProductModel;
    let app;

    beforeEach(function () {
      // Stub the members Service, handle this in separate tests
      oldSSR = membersService.ssr;
      membersService.ssr = {
        exchangeTokenForSession: sinon.stub(),
      };

      // Stub the members Service, handle this in separate tests
      oldProductModel = models.Product;
      models.Product = {
        findOne: sinon.stub(),
      };

      sinon.stub(urlUtils, 'getSubdir').returns('/blah');
      sinon.stub(urlUtils, 'getSiteUrl').returns('https://site.com/blah/');

      app = express();
      app.use(membersMiddleware.createSessionFromMagicLink);
      app.use((_req, res) => {
        res.sendStatus(204);
      });
    });

    afterEach(function () {
      membersService.ssr = oldSSR;
      models.Product = oldProductModel;
      sinon.restore();
    });

    it('calls next if url does not include a token', async function () {
      await request(app).get('/members').expect(204);
    });

    it('redirects correctly on success', async function () {
      // Fake token handling success
      membersService.ssr.exchangeTokenForSession.resolves({
        subscriptions: [
          {
            status: 'active',
            tier: {
              welcome_page_url: '',
            },
          },
        ],
      });

      await request(app)
        .get('/members')
        .query({ token: 'test', action: 'signup' })
        .expect(302)
        .expect('Location', '/blah/?action=signup&success=true');
    });

    it('redirects correctly on failure', async function () {
      // Fake token handling failure
      membersService.ssr.exchangeTokenForSession.rejects();

      await request(app)
        .get('/members')
        .query({ token: 'test', action: 'signup' })
        .expect(302)
        .expect('Location', '/blah/?action=signup&success=false');
    });

    it('appends errorCode to the redirect when the rejection has a string code', async function () {
      const err = new Error('This gift has expired.');
      err.code = 'GIFT_EXPIRED';
      membersService.ssr.exchangeTokenForSession.rejects(err);

      await request(app)
        .get('/members')
        .query({ token: 'test', action: 'subscribe' })
        .expect(302)
        .expect('Location', '/blah/?action=subscribe&errorCode=GIFT_EXPIRED&success=false');
    });

    it('does not append error context to the redirect', async function () {
      const err = new Error('Bad request');
      err.code = 'BAD_REQUEST';
      err.context = 'internal detail';
      membersService.ssr.exchangeTokenForSession.rejects(err);

      await request(app)
        .get('/members')
        .query({ token: 'test', action: 'subscribe' })
        .expect(302)
        .expect('Location', '/blah/?action=subscribe&errorCode=BAD_REQUEST&success=false');
    });

    it('does not append errorCode when the rejection has no code', async function () {
      membersService.ssr.exchangeTokenForSession.rejects(new Error('boom'));

      await request(app)
        .get('/members')
        .query({ token: 'test', action: 'subscribe' })
        .expect(302)
        .expect('Location', '/blah/?action=subscribe&success=false');
    });

    it('redirects free member to custom redirect on signup', async function () {
      // Fake token handling failure
      membersService.ssr.exchangeTokenForSession.resolves({});

      // Fake welcome page for free tier
      models.Product.findOne.resolves({
        get: () => {
          return 'https://custom.com/redirect/';
        },
      });

      await request(app)
        .get('/members')
        .query({ token: 'test', action: 'signup' })
        .expect(302)
        .expect('Location', 'https://custom.com/redirect/');
    });

    it('redirects paid member to custom redirect on signup', async function () {
      // Fake token handling failure
      membersService.ssr.exchangeTokenForSession.resolves({
        subscriptions: [
          {
            status: 'active',
            tier: {
              welcome_page_url: 'https://custom.com/paid',
            },
          },
        ],
      });

      await request(app)
        .get('/members')
        .query({ token: 'test', action: 'signup' })
        .expect(302)
        .expect('Location', 'https://custom.com/paid/');
    });

    it('redirects member to referrer param path on signin if it is on the site', async function () {
      // Fake token handling failure
      membersService.ssr.exchangeTokenForSession.resolves({});

      await request(app)
        .get('/members')
        .query({ token: 'test', action: 'signin', r: 'https://site.com/blah/my-post/#comment-123' })
        .expect(302)
        .expect(
          'Location',
          'https://site.com/blah/my-post/?action=signin&success=true#comment-123',
        );
    });

    it('redirects member to referrer param path on signup if it is on the site', async function () {
      // Fake token handling failure
      membersService.ssr.exchangeTokenForSession.resolves({});

      await request(app)
        .get('/members')
        .query({ token: 'test', action: 'signup', r: 'https://site.com/blah/my-post/#comment-123' })
        .expect(302)
        .expect(
          'Location',
          'https://site.com/blah/my-post/?action=signup&success=true#comment-123',
        );
    });

    it('redirects member to referrer param path on failure if it is on the site', async function () {
      membersService.ssr.exchangeTokenForSession.rejects();

      await request(app)
        .get('/members')
        .query({
          token: 'test',
          action: 'subscribe',
          r: 'https://site.com/blah/#/portal/account?giftRedemption=true',
        })
        .expect(302)
        .expect(
          'Location',
          'https://site.com/blah/?action=subscribe&success=false#/portal/account?giftRedemption=true',
        );
    });

    it('does not redirect to referrer param if it is external', async function () {
      // Fake token handling failure
      membersService.ssr.exchangeTokenForSession.resolves({});

      await request(app)
        .get('/members')
        .query({ token: 'test', action: 'signin', r: 'https://external.com/whatever/' })
        .expect(302)
        .expect('Location', '/blah/?action=signin&success=true');
    });

    const offSiteReferrers = [
      ['lookalike hostname', 'https://site.com.external.com/blah/'],
      ['userinfo before external host', 'https://site.com@external.com/blah/'],
      ['userinfo before site host', 'https://user@site.com/blah/'],
      ['different scheme', 'http://site.com/blah/'],
      ['different port', 'https://site.com:8080/blah/'],
      ['path outside subdirectory', 'https://site.com/other/'],
      ['sibling path sharing subdirectory prefix', 'https://site.com/blah-other/'],
      ['encoded dot segments', 'https://site.com/blah/%2e%2e/other/'],
      ['malformed', 'not a url'],
    ];

    for (const [description, referrer] of offSiteReferrers) {
      it(`does not redirect to referrer param on success: ${description}`, async function () {
        membersService.ssr.exchangeTokenForSession.resolves({});

        await request(app)
          .get('/members')
          .query({ token: 'test', action: 'signin', r: referrer })
          .expect(302)
          .expect('Location', '/blah/?action=signin&success=true');
      });

      it(`does not redirect to referrer param on failure: ${description}`, async function () {
        membersService.ssr.exchangeTokenForSession.rejects();

        await request(app)
          .get('/members')
          .query({ token: 'test', action: 'signin', r: referrer })
          .expect(302)
          .expect('Location', '/blah/?action=signin&success=false');
      });
    }
  });

  describe('loadIdentityTokenMember', function () {
    afterEach(function () {
      sinon.restore();
    });

    const run = async (body, getByToken) => {
      sinon.restore();
      sinon.stub(membersService, 'api').get(() => ({ members: { getByToken } }));
      const req = { body };
      const next = sinon.stub();

      await membersMiddleware.loadIdentityTokenMember(req, {}, next);

      sinon.assert.calledOnceWithExactly(next);
      return req.identityTokenMemberId;
    };

    it('sets the id of the member a verified token names', async function () {
      const getByToken = sinon.stub().resolves({ id: 'member-id' });

      assert.equal(await run({ identity: 'token' }, getByToken), 'member-id');
      sinon.assert.calledOnceWithExactly(getByToken, 'token');
    });

    it('sets null when the token does not verify', async function () {
      const getByToken = sinon.stub().rejects(new Error('invalid signature'));

      assert.equal(await run({ identity: 'forged' }, getByToken), null);
    });

    it('sets null when the token names no member', async function () {
      const getByToken = sinon.stub().resolves(null);

      assert.equal(await run({ identity: 'token' }, getByToken), null);
    });

    it('sets null without a token', async function () {
      const getByToken = sinon.stub();

      assert.equal(await run({}, getByToken), null);
      assert.equal(await run({ identity: { sub: 'member@example.com' } }, getByToken), null);
      sinon.assert.notCalled(getByToken);
    });
  });

  describe('getContentToken', function () {
    let oldSSR;
    let app;

    beforeEach(function () {
      oldSSR = membersService.ssr;
      membersService.ssr = { getContentTokenForMemberFromSession: sinon.stub() };
      app = express();
      app.get('/content-token', membersMiddleware.getContentToken);
      app.use((err, _req, res, _next) => {
        res.status(err.statusCode ?? 500).json({ code: err.code ?? null });
      });
    });

    afterEach(function () {
      membersService.ssr = oldSSR;
      sinon.restore();
    });

    it('returns the token for a signed-in member', async function () {
      membersService.ssr.getContentTokenForMemberFromSession.resolves('content-token');

      const res = await request(app).get('/content-token');

      assert.equal(res.status, 200);
      assert.equal(res.text, 'content-token');
    });

    it('answers 204 when there is no valid session', async function () {
      const { BadRequestError } = require('@tryghost/errors');
      membersService.ssr.getContentTokenForMemberFromSession.rejects(
        new BadRequestError({ message: 'Cookie ghost-members-ssr not found' }),
      );

      const res = await request(app).get('/content-token');

      assert.equal(res.status, 204);
    });

    it('reports an unexpected failure as an error, not as a missing session', async function () {
      const failure = Object.assign(new Error('database unavailable'), { code: 'DB_DOWN' });
      membersService.ssr.getContentTokenForMemberFromSession.rejects(failure);

      const res = await request(app).get('/content-token');

      assert.equal(res.status, 500);
      assert.equal(res.body.code, 'DB_DOWN');
    });
  });

  describe('updateMemberNewsletters', function () {
    // let oldMembersService;
    let req;
    let res;

    beforeEach(function () {
      req = { body: { newsletters: [], enable_comment_notifications: null } };
      res = { writeHead: sinon.stub(), end: sinon.stub() };
    });

    afterEach(function () {
      sinon.restore();
    });

    // auth happens prior to this middleware
    it('returns 404 if no member uuid is part of the request', async function () {
      req.query = {};

      // Call the middleware
      await membersMiddleware.updateMemberNewsletters(req, res);

      // Check behavior
      sinon.assert.calledOnce(res.writeHead);
      assert.equal(res.writeHead.firstCall.args[0], 404);
      sinon.assert.calledOnce(res.end);
      assert.equal(res.end.firstCall.args[0], 'Email address not found.');
    });

    // auth happens prior to this middleware
    it('returns 404 if member uuid is not found', async function () {
      req.query = { uuid: 'test' };
      sinon.stub(membersService, 'api').get(() => {
        return {
          members: {
            get: sinon.stub().resolves(),
          },
        };
      });

      // Call the middleware
      await membersMiddleware.updateMemberNewsletters(req, res);

      // Check behavior
      sinon.assert.calledOnce(res.writeHead);
      assert.equal(res.writeHead.firstCall.args[0], 404);
      sinon.assert.calledOnce(res.end);
      assert.equal(res.end.firstCall.args[0], 'Email address not found.');
    });

    it('attempts to update newsletters', async function () {
      res.json = sinon.stub();
      // member data appended if authed via uuid+key or session
      req.member = {
        id: 'test',
        email: 'test@email.com',
        name: 'Test Name',
        newsletters: [],
        enable_comment_notifications: false,
        status: 'free',
      };
      sinon.stub(membersService, 'api').get(() => {
        return {
          members: {
            update: sinon.stub().resolves({
              ...req.member,
              toJSON: () => JSON.stringify(req.member),
            }),
          },
        };
      });
      await membersMiddleware.updateMemberNewsletters(req, res);
      // the stubbing of the api is difficult to test with the current design, so we just check that the response is sent
      sinon.assert.calledOnce(res.json);
    });

    it('returns 400 on error', async function () {
      // use a malformed request to trigger an error
      // member data appended if authed via uuid+key or session
      req.member = {
        id: undefined,
        email: 'test@email.com',
        name: 'Test Name',
        newsletters: [],
        enable_comment_notifications: false,
        status: 'free',
      };
      sinon.stub(membersService, 'api').get(() => {
        return {
          members: {
            update: sinon.stub().rejects(new Error('Test Error')),
          },
        };
      });
      await membersMiddleware.updateMemberNewsletters(req, res);

      // Check behavior
      sinon.assert.calledOnce(res.writeHead);
      assert.equal(res.writeHead.firstCall.args[0], 400);
      sinon.assert.calledOnce(res.end);
      assert.equal(res.end.firstCall.args[0], 'Failed to update newsletters');
    });
  });

  describe('setAccessCookies (via accessInfoSession)', function () {
    // setAccessCookies is a private function called via onHeaders inside
    // accessInfoSession. We test it here by triggering the onHeaders
    // callback through res.writeHead(), which is how on-headers works.

    let req;
    let res;
    let next;
    const hmacSecret = crypto.randomBytes(64).toString('base64');
    const freeTierId = '000000000000000000000001';

    beforeEach(function () {
      req = { headers: {}, member: null };
      res = {
        _headers: {},
        getHeader: sinon.stub().returns([]),
        setHeader: sinon.stub(),
        writeHead: function (statusCode) {
          this.statusCode = statusCode;
        },
      };
      next = sinon.stub();

      // tiersService.service throws until init() runs; stub it directly
      sinon.stub(tiersService, 'service').get(() => ({
        api: {
          browse: sinon.stub().resolves({
            data: [{ id: freeTierId, type: 'free' }],
          }),
        },
      }));

      sinon
        .stub(config, 'get')
        .withArgs('cacheMembersContent:hmacSecret')
        .returns(hmacSecret)
        .withArgs('cacheMembersContent:enabled')
        .returns(true);
    });

    afterEach(function () {
      sinon.restore();
    });

    async function runAndFlushHeaders(member) {
      req.member = member;
      await membersMiddleware.accessInfoSession(req, res, next);
      // Trigger onHeaders callbacks by calling writeHead
      res.writeHead(200);
    }

    it('uses Path=/ for root site installs', async function () {
      sinon.stub(urlUtils, 'getSubdir').returns('');

      const member = {
        subscriptions: [{ status: 'active', tier: { id: freeTierId } }],
      };
      await runAndFlushHeaders(member);

      const setCookieArgs = res.setHeader.args.find((args) => args[0] === 'Set-Cookie');
      assert.ok(setCookieArgs, 'Set-Cookie header should be set');
      const cookies = setCookieArgs[1];
      const accessCookie = cookies.find((c) => c.startsWith('ghost-access='));
      const hmacCookie = cookies.find((c) => c.startsWith('ghost-access-hmac='));
      assert.ok(accessCookie, 'ghost-access cookie should be set');
      assert.ok(hmacCookie, 'ghost-access-hmac cookie should be set');
      assert.ok(
        accessCookie.includes('Path=/;'),
        `Expected Path=/ in ghost-access: ${accessCookie}`,
      );
      assert.ok(
        hmacCookie.includes('Path=/;'),
        `Expected Path=/ in ghost-access-hmac: ${hmacCookie}`,
      );
    });

    it('uses Path=/subdir for subdirectory site installs', async function () {
      sinon.stub(urlUtils, 'getSubdir').returns('/subdir');

      const member = {
        subscriptions: [{ status: 'active', tier: { id: freeTierId } }],
      };
      await runAndFlushHeaders(member);

      const setCookieArgs = res.setHeader.args.find((args) => args[0] === 'Set-Cookie');
      assert.ok(setCookieArgs, 'Set-Cookie header should be set');
      const cookies = setCookieArgs[1];
      const accessCookie = cookies.find((c) => c.startsWith('ghost-access='));
      const hmacCookie = cookies.find((c) => c.startsWith('ghost-access-hmac='));
      assert.ok(accessCookie, 'ghost-access cookie should be set');
      assert.ok(hmacCookie, 'ghost-access-hmac cookie should be set');
      assert.ok(
        accessCookie.includes('Path=/subdir;'),
        `Expected Path=/subdir in ghost-access: ${accessCookie}`,
      );
      assert.ok(
        hmacCookie.includes('Path=/subdir;'),
        `Expected Path=/subdir in ghost-access-hmac: ${hmacCookie}`,
      );
    });

    it('clears cookies with Path=/ for root site installs', async function () {
      sinon.stub(urlUtils, 'getSubdir').returns('');
      req.headers.cookie = 'ghost-access=stale';

      await runAndFlushHeaders(null);

      const setCookieArgs = res.setHeader.args.find((args) => args[0] === 'Set-Cookie');
      assert.ok(setCookieArgs, 'Set-Cookie header should be set');
      const cookies = setCookieArgs[1];
      const accessCookie = cookies.find((c) => c.startsWith('ghost-access='));
      const hmacCookie = cookies.find((c) => c.startsWith('ghost-access-hmac='));
      assert.ok(accessCookie, 'ghost-access cookie should be set');
      assert.ok(hmacCookie, 'ghost-access-hmac cookie should be set');
      assert.match(
        accessCookie,
        /^ghost-access=null;.*Path=\/;/,
        `Expected null with Path=/ in ghost-access: ${accessCookie}`,
      );
      assert.match(
        hmacCookie,
        /^ghost-access-hmac=null;.*Path=\/;/,
        `Expected null with Path=/ in ghost-access-hmac: ${hmacCookie}`,
      );
    });

    it('clears cookies with Path=/subdir for subdirectory site installs', async function () {
      sinon.stub(urlUtils, 'getSubdir').returns('/subdir');
      req.headers.cookie = 'ghost-access=stale';

      await runAndFlushHeaders(null);

      const setCookieArgs = res.setHeader.args.find((args) => args[0] === 'Set-Cookie');
      assert.ok(setCookieArgs, 'Set-Cookie header should be set');
      const cookies = setCookieArgs[1];
      const accessCookie = cookies.find((c) => c.startsWith('ghost-access='));
      const hmacCookie = cookies.find((c) => c.startsWith('ghost-access-hmac='));
      assert.ok(accessCookie, 'ghost-access cookie should be set');
      assert.ok(hmacCookie, 'ghost-access-hmac cookie should be set');
      assert.match(
        accessCookie,
        /^ghost-access=null;.*Path=\/subdir;/,
        `Expected null with Path=/subdir in ghost-access: ${accessCookie}`,
      );
      assert.match(
        hmacCookie,
        /^ghost-access-hmac=null;.*Path=\/subdir;/,
        `Expected null with Path=/subdir in ghost-access-hmac: ${hmacCookie}`,
      );
    });
  });
});
