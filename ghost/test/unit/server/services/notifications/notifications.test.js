const assert = require('node:assert/strict');
const { assertExists } = require('../../../../utils/assertions');
const sinon = require('sinon');

const ghostVersion = require('@tryghost/version');
const moment = require('moment');
const Notifications = require('../../../../../core/server/services/notifications/notifications');
const { owner } = require('../../../../utils/fixtures/context');

describe('Notifications Service', function () {
  afterEach(function () {
    sinon.restore();
  });

  describe('add', function () {
    it('adds a single notification when no previous exist', function () {
      const existingNotifications = [];
      const settingsCache = {
        get: sinon.fake.returns(existingNotifications),
      };

      sinon.stub(ghostVersion, 'full').value('4.1.0');
      const notificationsSvc = new Notifications({
        settingsCache,
      });

      const { allNotifications, notificationsToAdd } = notificationsSvc.add({
        notifications: [
          {
            custom: true,
            createdAt: moment().toDate(),
            status: 'alert',
            type: 'info',
            dismissible: false,
            top: true,
            message: 'Hello test world!',
          },
        ],
      });

      assert.equal(allNotifications.length, 0);
      assert.equal(notificationsToAdd.length, 1);

      const createdNotification = notificationsToAdd[0];

      assertExists(createdNotification.id);
      assert.equal(createdNotification.custom, true);
      assertExists(createdNotification.createdAt);
      assert.equal(createdNotification.status, 'alert');
      assert.equal(createdNotification.type, 'info');
      assert.equal(createdNotification.dismissible, false);
      assert.equal(createdNotification.top, true);
      assert.equal(createdNotification.message, 'Hello test world!');
      assert.equal(createdNotification.createdAtVersion, '4.1.0');
    });

    it('sanitizes notification HTML before returning it for storage', function () {
      const settingsCache = {
        get: sinon.fake.returns([]),
      };

      const notificationsSvc = new Notifications({ settingsCache });
      const { notificationsToAdd } = notificationsSvc.add({
        notifications: [
          {
            message:
              '<p>Keep <strong>formatting</strong> and <a href="https://ghost.org" onclick="alert(1)">safe links</a>.</p><script>alert(1)</script>',
          },
        ],
      });

      assert.equal(
        notificationsToAdd[0].message,
        '<p>Keep <strong>formatting</strong> and <a href="https://ghost.org" target="_blank" rel="noopener noreferrer">safe links</a>.</p>',
      );
    });

    it('takes the versions a re-sent notice covers, keeping who dismissed it', function () {
      const stored = [
        {
          custom: true,
          dismissible: false,
          id: 'advisory',
          type: 'error',
          message: 'Update Ghost now',
          addedAt: '2026-12-01T00:00:00.000Z',
          createdAtVersion: '6.35.0',
          seenBy: ['another-user'],
        },
      ];
      sinon.stub(ghostVersion, 'full').value('6.35.1');
      const notificationsSvc = new Notifications({
        settingsCache: { get: sinon.fake.returns(stored) },
      });
      // Stored without versions, it falls back to the version it was stored on.
      assert.equal(notificationsSvc.browse({ user: owner }).length, 0);

      const { allNotifications, notificationsToAdd, changed } = notificationsSvc.add({
        notifications: [
          {
            custom: true,
            id: 'advisory',
            type: 'error',
            message: 'Update Ghost now',
            versionRange: '>=4.0.0 <=6.36.0',
          },
        ],
      });

      assert.equal(notificationsToAdd.length, 0);
      assert.equal(changed, true);
      assert.equal(allNotifications[0].versionRange, '>=4.0.0 <=6.36.0');
      assert.deepEqual(allNotifications[0].seenBy, ['another-user']);
      assert.equal(notificationsSvc.browse({ user: owner }).length, 1);
    });

    it('changes nothing when a notice is sent again with the same versions', function () {
      sinon.stub(ghostVersion, 'full').value('6.35.1');
      const notificationsSvc = new Notifications({
        settingsCache: {
          get: sinon.fake.returns([
            {
              custom: true,
              id: 'advisory',
              message: 'Update Ghost now',
              versionRange: '<=6.36.0',
              createdAtVersion: '6.35.1',
            },
          ]),
        },
      });

      const { changed } = notificationsSvc.add({
        notifications: [
          { custom: true, id: 'advisory', message: 'Update Ghost now', versionRange: '<=6.36.0' },
        ],
      });

      assert.equal(changed, false);
    });

    it('keeps a stored release when it is sent again alongside another notice', function () {
      const stored = [
        { custom: false, id: 'release', message: 'Ghost 6.82.0 is out', releaseVersion: '6.82.0' },
        { custom: true, id: 'advisory', message: 'Update Ghost now' },
      ];
      sinon.stub(ghostVersion, 'full').value('6.81.0');
      const notificationsSvc = new Notifications({
        settingsCache: { get: sinon.fake.returns(stored) },
      });

      const { allNotifications, changed } = notificationsSvc.add({
        notifications: [
          {
            custom: false,
            id: 'release',
            message: 'Ghost 6.82.0 is out',
            releaseVersion: '6.82.0',
          },
          { custom: true, id: 'advisory', message: 'Update Ghost now', versionRange: '<=6.81.0' },
        ],
      });

      assert.equal(changed, true);
      assert.deepEqual(
        allNotifications.map(({ id }) => id),
        ['release', 'advisory'],
      );
    });

    it('replaces the stored release with a new one', function () {
      sinon.stub(ghostVersion, 'full').value('6.81.0');
      const notificationsSvc = new Notifications({
        settingsCache: {
          get: sinon.fake.returns([
            {
              custom: false,
              id: 'old-release',
              message: 'Ghost 6.82.0 is out',
              releaseVersion: '6.82.0',
            },
          ]),
        },
      });

      const { allNotifications, notificationsToAdd } = notificationsSvc.add({
        notifications: [
          {
            custom: false,
            id: 'new-release',
            message: 'Ghost 6.83.0 is out',
            releaseVersion: '6.83.0',
          },
        ],
      });

      assert.deepEqual(allNotifications, []);
      assert.deepEqual(
        notificationsToAdd.map(({ id }) => id),
        ['new-release'],
      );
    });

    it('keeps the content a notice was first stored with', function () {
      sinon.stub(ghostVersion, 'full').value('6.35.1');
      const stored = {
        custom: true,
        dismissible: false,
        id: 'advisory',
        type: 'error',
        message: 'Update Ghost now',
        versionRange: '<=6.36.0',
        createdAtVersion: '6.35.1',
      };
      const notificationsSvc = new Notifications({
        settingsCache: { get: sinon.fake.returns([{ ...stored }]) },
      });

      const { allNotifications, changed } = notificationsSvc.add({
        notifications: [
          { ...stored, dismissible: true, type: 'info', message: 'This advisory was withdrawn.' },
        ],
      });

      assert.equal(changed, false);
      const [{ type, dismissible, message }] = allNotifications;
      assert.deepEqual(
        { type, dismissible, message },
        {
          type: 'error',
          dismissible: false,
          message: 'Update Ghost now',
        },
      );
    });

    it('keeps an advisory and who dismissed it while another one is sent instead', function () {
      sinon.stub(ghostVersion, 'full').value('6.35.1');
      let stored = [];
      const notificationsSvc = new Notifications({ settingsCache: { get: () => stored } });
      const advisory = (id) => ({
        custom: true,
        id,
        type: 'error',
        message: `Advisory ${id}`,
        versionRange: '<=6.36.0',
      });
      const added = [];
      const check = (notice) => {
        const { allNotifications, notificationsToAdd } = notificationsSvc.add({
          notifications: [notice],
        });
        added.push(...notificationsToAdd.map(({ id }) => id));
        stored = allNotifications.concat(notificationsToAdd);
      };

      check(advisory('a'));
      // user-1 dismisses A.
      stored.find(({ id }) => id === 'a').seenBy = ['user-1'];
      check(advisory('b'));
      check(advisory('a'));

      assert.deepEqual(added, ['a', 'b']);
      assert.deepEqual(
        notificationsSvc.browse({ user: { id: 'user-1' } }).map(({ id }) => id),
        ['b'],
      );
    });

    it('keeps the stored release when a notice without a custom flag is added', function () {
      sinon.stub(ghostVersion, 'full').value('6.81.0');
      const notificationsSvc = new Notifications({
        settingsCache: {
          get: sinon.fake.returns([
            {
              custom: false,
              id: 'release',
              message: 'Ghost 6.83.0 is out',
              releaseVersion: '6.83.0',
            },
          ]),
        },
      });

      // Ghost's mail warning has no `custom` field.
      const { allNotifications, notificationsToAdd } = notificationsSvc.add({
        notifications: [{ type: 'warn', message: 'Ghost is currently unable to send email.' }],
      });

      assert.deepEqual(
        [...allNotifications, ...notificationsToAdd].map(({ message }) => message),
        ['Ghost 6.83.0 is out', 'Ghost is currently unable to send email.'],
      );
    });

    for (const order of ['warning first', 'release first']) {
      it(`stores both a warning and a release sent together, ${order}`, function () {
        sinon.stub(ghostVersion, 'full').value('6.81.0');
        let stored = [];
        const notificationsSvc = new Notifications({ settingsCache: { get: () => stored } });
        const warning = { type: 'warn', message: 'Ghost is currently unable to send email.' };
        const release = { custom: false, message: 'Ghost 6.83.0 is out', releaseVersion: '6.83.0' };

        const { notificationsToAdd } = notificationsSvc.add({
          notifications: order === 'warning first' ? [warning, release] : [release, warning],
        });

        assert.deepEqual(notificationsToAdd.map(({ message }) => message).sort(), [
          'Ghost 6.83.0 is out',
          'Ghost is currently unable to send email.',
        ]);
        const [first, second] = notificationsToAdd;
        assert.notEqual(first.id, second.id);

        // Dismissing one leaves the other unseen.
        stored = notificationsToAdd;
        const dismissed = notificationsSvc.destroy({
          notificationId: first.id,
          user: { id: 'user-1' },
        });
        assert.deepEqual(
          dismissed.map(({ id, seenBy }) => [id, seenBy]),
          [
            [first.id, ['user-1']],
            [second.id, undefined],
          ],
        );
      });
    }

    it('treats a release flagged custom: 0 as a release', function () {
      sinon.stub(ghostVersion, 'full').value('6.81.0');
      const release = (version) => ({
        custom: 0,
        id: `release-${version}`,
        message: `Ghost ${version} is out`,
        releaseVersion: version,
      });
      let stored = [release('6.82.0')];
      const notificationsSvc = new Notifications({ settingsCache: { get: () => stored } });

      const { allNotifications, notificationsToAdd } = notificationsSvc.add({
        notifications: [release('6.83.0')],
      });
      stored = allNotifications.concat(notificationsToAdd);

      assert.deepEqual(
        stored.map(({ id, custom }) => [id, custom]),
        [['release-6.83.0', false]],
      );
      assert.deepEqual(
        notificationsSvc.browse({ user: owner }).map(({ id }) => id),
        ['release-6.83.0'],
      );
    });

    it('offers the newest of new releases sent together, older first', function () {
      sinon.stub(ghostVersion, 'full').value('6.81.0');
      let stored = [];
      const notificationsSvc = new Notifications({ settingsCache: { get: () => stored } });

      const { allNotifications, notificationsToAdd } = notificationsSvc.add({
        notifications: [
          { custom: false, id: 'older', message: 'Ghost 6.82.0 is out', releaseVersion: '6.82.0' },
          { custom: false, id: 'newer', message: 'Ghost 6.83.0 is out', releaseVersion: '6.83.0' },
        ],
      });
      stored = allNotifications.concat(notificationsToAdd);

      assert.deepEqual(
        notificationsSvc.browse({ user: { id: 'user-1' } }).map(({ id }) => id),
        ['newer'],
      );
    });

    it('keeps one mail warning however often sending fails', function () {
      sinon.stub(ghostVersion, 'full').value('6.81.0');
      let stored = [
        { custom: false, id: 'release', message: 'Ghost 6.83.0 is out', releaseVersion: '6.83.0' },
      ];
      const notificationsSvc = new Notifications({ settingsCache: { get: () => stored } });

      for (let i = 0; i < 3; i += 1) {
        const { allNotifications, notificationsToAdd } = notificationsSvc.add({
          notifications: [
            {
              id: 'direct-mail-unavailable',
              type: 'warn',
              message: 'Ghost is currently unable to send email.',
            },
          ],
        });
        stored = allNotifications.concat(notificationsToAdd);
      }

      assert.deepEqual(
        stored.map(({ id }) => id),
        ['release', 'direct-mail-unavailable'],
      );
    });

    it('stores one notice for an ID sent twice in one batch', function () {
      sinon.stub(ghostVersion, 'full').value('6.81.0');
      let stored = [];
      const notificationsSvc = new Notifications({ settingsCache: { get: () => stored } });
      const release = { custom: false, id: 'release', releaseVersion: '6.83.0' };

      const { allNotifications, notificationsToAdd } = notificationsSvc.add({
        notifications: [
          { ...release, message: 'Ghost 6.83.0 is out' },
          { ...release, message: 'Ghost 6.83.0 is out, with a fix' },
        ],
      });
      stored = allNotifications.concat(notificationsToAdd);

      assert.deepEqual(
        stored.map(({ id, message }) => [id, message]),
        [['release', 'Ghost 6.83.0 is out']],
      );
      const user = { id: 'user-1' };
      stored = notificationsSvc.destroy({ notificationId: 'release', user });
      assert.deepEqual(notificationsSvc.browse({ user }), []);
    });

    it('shows a notice without versions that is sent again after an upgrade', function () {
      const warning = {
        id: 'direct-mail-unavailable',
        type: 'warn',
        message: 'Ghost is currently unable to send email.',
      };
      const user = { id: 'user-1' };
      let stored = [];
      const notificationsSvc = new Notifications({ settingsCache: { get: () => stored } });
      const send = () => {
        const { allNotifications, notificationsToAdd, changed } = notificationsSvc.add({
          notifications: [warning],
        });
        stored = allNotifications.concat(notificationsToAdd);
        return changed;
      };

      sinon.stub(ghostVersion, 'full').value('6.80.0');
      send();
      assert.equal(send(), false, 'sending it again on the same version changes nothing');
      assert.equal(notificationsSvc.browse({ user }).length, 1);

      sinon.stub(ghostVersion, 'full').value('6.81.0');
      assert.deepEqual(notificationsSvc.browse({ user }), [], 'the upgrade hides it');
      assert.equal(send(), true);
      assert.deepEqual(
        stored.map(({ id, createdAtVersion }) => [id, createdAtVersion]),
        [['direct-mail-unavailable', '6.81.0']],
      );
      assert.equal(notificationsSvc.browse({ user }).length, 1);
    });

    it('generates an ID for a notice sent with an undefined one', function () {
      const notificationsSvc = new Notifications({ settingsCache: { get: () => [] } });

      const { notificationsToAdd } = notificationsSvc.add({
        notifications: [{ id: undefined, custom: true, message: 'Notice' }],
      });

      assert.match(notificationsToAdd[0].id, /^[0-9a-f]{24}$/);
    });

    it('rejects non-string messages', function () {
      const settingsCache = {
        get: sinon.fake.returns([]),
      };

      const notificationsSvc = new Notifications({ settingsCache });

      assert.throws(
        () =>
          notificationsSvc.add({
            notifications: [{ message: { invalid: true } }],
          }),
        {
          message: 'Notification message must be a string.',
        },
      );
    });
  });

  describe('browse', function () {
    it('sanitizes notifications that were stored before write sanitization', function () {
      const settingsCache = {
        get: sinon.fake.returns([
          {
            custom: true,
            message:
              '<p>Keep <em>formatting</em>.</p><img src=x onerror="alert(1)"><script>alert(1)</script>',
            addedAt: '2021-03-17T01:41:20.906Z',
          },
        ]),
      };

      const notificationSvc = new Notifications({ settingsCache });
      const notifications = notificationSvc.browse({ user: owner });

      assert.equal(notifications[0].message, '<p>Keep <em>formatting</em>.</p>');
    });

    it('neutralizes non-string messages that were stored previously', function () {
      const settingsCache = {
        get: sinon.fake.returns([
          {
            custom: true,
            message: { invalid: true },
            addedAt: '2021-03-17T01:41:20.906Z',
          },
        ]),
      };

      const notificationSvc = new Notifications({ settingsCache });
      const notifications = notificationSvc.browse({ user: owner });

      assert.equal(notifications[0].message, '');
    });

    it('can browse non-major version upgrade notifications', function () {
      const settingsCache = {
        get: sinon.fake.returns([
          {
            dismissible: true,
            id: '130f7c24-113a-4768-a698-12a8b34223f1',
            type: 'info',
            message: `<strong>Ghost 5.1.3 is now available</strong> - You are using an old version of Ghost, which means you don't have access to the latest features. <a href=\'https://ghost.org/changelog/4/\' target=\'_blank\' rel=\'noopener\'>Read more!</a>`,
            createdAt: '2021-03-16T12:55:20.000Z',
            addedAt: '2021-03-17T01:41:20.906Z',
          },
        ]),
      };

      sinon.stub(ghostVersion, 'full').value('4.1.0');
      const notificationSvc = new Notifications({
        settingsCache,
      });

      const notifications = notificationSvc.browse({ user: owner });

      assertExists(notifications);
      assert.equal(notifications.length, 1);
    });

    it('can browse major version upgrade notifications', function () {
      const settingsCache = {
        get: sinon.fake.returns([
          {
            dismissible: true,
            location: 'bottom',
            status: 'alert',
            id: '130f7c24-113a-4768-a698-12a8b34223f6',
            custom: true,
            createdAt: '2021-03-16T12:55:20.000Z',
            type: 'info',
            top: true,
            message: `<strong>Ghost 5.0 is now available</strong> - You are using an old version of Ghost, which means you don't have access to the latest features. <a href=\'https://ghost.org/changelog/4/\' target=\'_blank\' rel=\'noopener\'>Read more!</a>`,
            seen: true,
            addedAt: '2021-03-17T01:41:20.906Z',
            seenBy: ['1'],
          },
        ]),
      };

      sinon.stub(ghostVersion, 'full').value('4.0.0');
      const notificationSvc = new Notifications({
        settingsCache,
      });

      const notifications = notificationSvc.browse({ user: owner });

      assertExists(notifications);
      assert.equal(notifications.length, 1);
    });

    it('cannot see 2.0 version upgrade notifications in Ghost 3.0', function () {
      const settingsCache = {
        get: sinon.fake.returns([
          {
            dismissible: true,
            location: 'bottom',
            status: 'alert',
            id: '130f7c24-113a-4768-a698-12a8b34223f7',
            custom: true,
            createdAt: '2020-03-16T12:55:20.000Z',
            type: 'info',
            top: true,
            message: `<strong>Ghost 2.0 is now available</strong> - You are using an old version of Ghost, which means you don't have access to the latest features.`,
            seen: true,
            addedAt: '2020-03-17T01:41:20.906Z',
            seenBy: ['1'],
          },
        ]),
      };

      sinon.stub(ghostVersion, 'full').value('3.0.0');
      const notificationSvc = new Notifications({
        settingsCache,
      });

      const notifications = notificationSvc.browse({ user: owner });

      assertExists(notifications);
      assert.equal(notifications.length, 0);
    });

    it('cannot see 4.0 version upgrade notifications in Ghost 4.0', function () {
      const settingsCache = {
        get: sinon.fake.returns([
          {
            dismissible: true,
            location: 'bottom',
            status: 'alert',
            id: '130f7c24-113a-4768-a698-12a8b34223f8',
            custom: true,
            createdAt: '2021-03-16T12:55:20.000Z',
            type: 'info',
            top: true,
            message: `<strong>Ghost 4.0 is now available</strong> - You are using an old version of Ghost, which means you don't have access to the latest features.`,
            seen: true,
            addedAt: '2021-03-17T01:41:20.906Z',
            seenBy: ['1'],
          },
        ]),
      };

      sinon.stub(ghostVersion, 'full').value('4.0.0');
      const notificationSvc = new Notifications({
        settingsCache,
      });

      const notifications = notificationSvc.browse({ user: owner });

      assertExists(notifications);
      assert.equal(notifications.length, 0);
    });

    it('cannot see 5.0 version upgrade notifications in Ghost 5.0', function () {
      const settingsCache = {
        get: sinon.fake.returns([
          {
            dismissible: true,
            location: 'bottom',
            status: 'alert',
            id: '130f7c24-113a-4768-a698-12a8b34223f9',
            custom: true,
            createdAt: '2022-03-16T12:55:20.000Z',
            type: 'info',
            top: true,
            message: `<strong>Ghost 5.0 is now available</strong> - You are using an old version of Ghost, which means you don't have access to the latest features.`,
            seen: true,
            addedAt: '2022-03-17T01:41:20.906Z',
            seenBy: ['1'],
          },
        ]),
      };

      sinon.stub(ghostVersion, 'full').value('5.0.0');
      const notificationSvc = new Notifications({
        settingsCache,
      });

      const notifications = notificationSvc.browse({ user: owner });

      assertExists(notifications);
      assert.equal(notifications.length, 0);
    });

    it('filters out outdated notifications', function () {
      const settingsCache = {
        get: sinon.fake.returns([
          {
            dismissible: true,
            custom: true,
            id: '130f7c24-113a-4768-a698-12a8b34223f1',
            type: 'info',
            message: 'too old to show',
            createdAt: '2021-03-16T12:55:20.000Z',
            addedAt: '2021-03-17T01:41:20.906Z',
            createdAtVersion: '4.0.1',
          },
          {
            dismissible: true,
            custom: true,
            id: '130f7c24-113a-4768-a698-12a8b34223f2',
            type: 'info',
            message: 'should be visible',
            createdAt: '2021-03-16T12:55:20.000Z',
            addedAt: '2021-03-17T01:41:20.906Z',
            createdAtVersion: '4.1.0',
          },
          {
            dismissible: true,
            custom: true,
            id: '130f7c24-113a-4768-a698-12a8b34223f2',
            type: 'info',
            message: 'visible even though without a created at property',
            createdAt: '2021-03-16T12:55:20.000Z',
            addedAt: '2021-03-17T01:41:20.906Z',
          },
        ]),
      };

      sinon.stub(ghostVersion, 'full').value('4.1.0');
      const notificationSvc = new Notifications({
        settingsCache,
      });

      const notifications = notificationSvc.browse({ user: owner });

      assertExists(notifications);
      assert.equal(notifications.length, 2);
      assert.equal(notifications[0].message, 'should be visible');
      assert.equal(notifications[1].message, 'visible even though without a created at property');
    });
  });

  describe('browse with the versions the update check sent', function () {
    function browseOn(version, notification) {
      sinon.stub(ghostVersion, 'full').value(version);
      const notificationsSvc = new Notifications({
        settingsCache: {
          get: sinon.fake.returns([
            {
              id: 'notice',
              message: 'Notice',
              addedAt: '2026-12-01T00:00:00.000Z',
              ...notification,
            },
          ]),
        },
      });
      return notificationsSvc.browse({ user: { id: 'user-1' } });
    }

    it('shows an advisory after an upgrade its range still covers', function () {
      const advisory = {
        custom: true,
        createdAtVersion: '6.35.0',
        versionRange: '>=4.0.0 <=6.36.0',
      };
      assert.equal(browseOn('6.35.1', advisory).length, 1);
      assert.equal(browseOn('6.37.0', advisory).length, 0);
    });

    it('shows a release only while it is newer than the running version', function () {
      const release = { custom: false, createdAtVersion: '6.80.0', releaseVersion: '6.82.0' };
      assert.equal(browseOn('6.81.0', release).length, 1);
      assert.equal(browseOn('6.82.0', release).length, 0);
      assert.equal(browseOn('6.82.1', release).length, 0);
    });

    it('offers only the newest release', function () {
      sinon.stub(ghostVersion, 'full').value('6.81.0');
      const notificationsSvc = new Notifications({
        settingsCache: {
          get: sinon.fake.returns([
            {
              custom: false,
              id: 'current',
              message: 'Ghost 6.83.0 is out',
              releaseVersion: '6.83.0',
              addedAt: '2026-12-01T00:00:00.000Z',
            },
            {
              custom: false,
              id: 'older',
              message: 'Ghost 6.82.0 is out',
              releaseVersion: '6.82.0',
              addedAt: '2026-12-02T00:00:00.000Z',
            },
          ]),
        },
      });

      assert.deepEqual(
        notificationsSvc.browse({ user: { id: 'user-1' } }).map(({ id }) => id),
        ['current'],
      );
    });

    it('treats an empty range as no range', function () {
      sinon.stub(ghostVersion, 'full').value('6.81.0');
      const notificationsSvc = new Notifications({
        settingsCache: {
          get: () => [
            {
              custom: true,
              id: 'advisory',
              message: 'Update Ghost now',
              versionRange: '',
              createdAtVersion: '6.80.0',
              addedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
        },
      });

      assert.deepEqual(notificationsSvc.browse({ user: owner }), []);
    });

    it('still hides a notice the current user dismissed', function () {
      const advisory = { custom: true, versionRange: '<=6.36.0', seenBy: ['user-1'] };
      assert.equal(browseOn('6.35.0', advisory).length, 0);
    });
  });

  describe('Stored notifications data corruption recovery', function () {
    it('should correct broken notifications data on browse', function () {
      const settingsCache = {
        get: sinon.fake.returns({
          message: 'this object should be an array!',
        }),
      };
      const settingsModelStub = sinon.stub().resolves();

      const notificationSvc = new Notifications({
        settingsCache,
        SettingsModel: {
          edit: settingsModelStub,
        },
      });

      const notifications = notificationSvc.browse({ user: owner });

      assertExists(notifications);
      assert.equal(notifications.length, 0);

      sinon.assert.called(settingsModelStub);
      assert.deepEqual(settingsModelStub.args[0][0], [
        {
          key: 'notifications',
          value: '[]',
        },
      ]);
    });

    it('does not trigger correction when the data is in valid format', function () {
      const settingsCache = {
        get: sinon.fake.returns([
          {
            message: 'this works! 5.1.0',
          },
        ]),
      };
      const settingsModelStub = sinon.stub().resolves();

      sinon.stub(ghostVersion, 'full').value('5.0.0');
      const notificationSvc = new Notifications({
        settingsCache,
        SettingsModel: {
          edit: settingsModelStub,
        },
      });

      const notifications = notificationSvc.browse({ user: owner });

      assertExists(notifications);
      assert.equal(notifications.length, 1);

      sinon.assert.notCalled(settingsModelStub);
    });
  });
});
