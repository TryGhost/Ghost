const moment = require('moment-timezone');
const semver = require('semver');
const _ = require('lodash');
const errors = require('@tryghost/errors');
const ghostVersion = require('@tryghost/version');
const tpl = require('@tryghost/tpl');
const ObjectId = require('bson-objectid').default;
const { sanitizeNotificationHtml } = require('./sanitize-notification-html');

const messages = {
  noPermissionToDismissNotif: 'You do not have permission to dismiss this notification.',
  notificationDoesNotExist: 'Notification does not exist.',
  invalidNotificationMessage: 'Notification message must be a string.',
};

const sanitizeMessage = (message) => {
  if (typeof message !== 'string') {
    return '';
  }

  return sanitizeNotificationHtml(message);
};

// The update check has sent `custom` as 0 or 1, so only whether it is truthy counts.
const withBooleanCustom = (notification) =>
  Object.hasOwn(notification, 'custom')
    ? { ...notification, custom: Boolean(notification.custom) }
    : notification;

// Only the versions a re-sent notice covers change; its content stays as first stored.
const UPDATABLE_FIELDS = ['versionRange', 'releaseVersion', 'createdAtVersion'];

/** Orders releases by version; one without a version sorts before any with one. */
function compareReleases(a, b) {
  const aVersion = semver.valid(a.releaseVersion);
  const bVersion = semver.valid(b.releaseVersion);
  if (aVersion && bVersion) {
    return semver.compare(aVersion, bVersion);
  }
  return Number(Boolean(aVersion)) - Number(Boolean(bVersion));
}

class Notifications {
  /**
   *
   * @param {Object} options
   * @param {Object} options.settingsCache - settings cache instance
   * @param {Object} options.SettingsModel - Ghost's Setting model instance
   */
  constructor({ settingsCache, SettingsModel }) {
    this.settingsCache = settingsCache;
    this.SettingsModel = SettingsModel;
  }

  /**
   * @returns {Object[]} - all notifications
   */
  fetchAllNotifications() {
    const allNotifications = this.settingsCache.get('notifications');

    // @TODO: this check can be removed to improve read operation perf. It's here only because
    //        reads are done often and this gives a possibility to self-heal any broken records.
    //        The check can be removed/moved to write operations once we have the guardrails on that
    //        level long enough and are confident there's no broken data in the DB (e.g few minors after Ghost v5?)
    if (!this.areNotificationsValid(allNotifications)) {
      // Not using "await" here and doing the "fire-and-forget" because the result is know beforehand
      // We only care for the notifications to ge into "correct" state eventually and work properly with next request
      this.dangerousDestroyAll();
      return [];
    }

    allNotifications.forEach((notification) => {
      notification.addedAt = moment(notification.addedAt).toDate();
      // Sanitising on read protects installs with notifications that were
      // persisted before write-side sanitisation was introduced.
      notification.message = sanitizeMessage(notification.message);
      if (Object.hasOwn(notification, 'custom')) {
        notification.custom = Boolean(notification.custom);
      }
    });

    return allNotifications;
  }

  /**
   *
   * @param {Object[]} notifications - objects to check if they have valid notifications array format
   *
   * @returns {boolean}
   */
  areNotificationsValid(notifications) {
    if (!Array.isArray(notifications)) {
      return false;
    }

    return true;
  }

  wasSeen(notification, user) {
    if (notification.seenBy === undefined) {
      return notification.seen;
    } else {
      return notification.seenBy.includes(user.id);
    }
  }

  /**
   * Whether a notice covers this Ghost version, from the versions the update check sent with it.
   * Matches the update check, which compares the version without any pre-release part.
   *
   * @returns {boolean|undefined} undefined when the notice carries no versions
   */
  appliesToVersion(notification) {
    const version = semver.coerce(ghostVersion.full)?.version;
    if (!version) {
      return undefined;
    }
    // An empty range would match every version, so it counts as none.
    if (notification.versionRange && semver.validRange(notification.versionRange)) {
      return semver.satisfies(version, notification.versionRange);
    }
    if (semver.valid(notification.releaseVersion)) {
      return semver.gt(notification.releaseVersion, version);
    }
    return undefined;
  }

  browse({ user }) {
    let allNotifications = this.fetchAllNotifications();
    allNotifications = _.orderBy(allNotifications, 'addedAt', 'desc');
    const blogVersion = semver.clean(ghostVersion.full);

    allNotifications = allNotifications.filter((notification) => {
      const applies = this.appliesToVersion(notification);
      if (applies !== undefined) {
        return applies && !this.wasSeen(notification, user);
      }

      if (notification.createdAtVersion && !this.wasSeen(notification, user)) {
        return semver.gte(semver.clean(notification.createdAtVersion), blogVersion);
      } else {
        // NOTE: Filtering by version below is just a patch for bigger problem - notifications are not removed
        //       after Ghost update. Logic below should be removed when Ghost upgrade detection
        //       is done (https://github.com/TryGhost/Ghost/issues/10236) and notifications are
        //       be removed permanently on upgrade event.
        // NOTE: this whole else block can be removed with the first version after Ghost v5.0
        //       as the "createdAtVersion" mechanism will be enough to detect major version updates.
        const ghostMajorRegEx = /Ghost (?<major>\d).0 is now available/gi;
        const ghostSec43 = /GHSA-9fgx-q25h-jxrg/gi;

        // CASE: do not return old release notification
        if (
          notification.message &&
          (!notification.custom ||
            notification.message.match(ghostMajorRegEx) ||
            notification.message.match(ghostSec43))
        ) {
          let notificationVersion = notification.message.match(/(\d+\.\d+\.\d+)/);

          if (!notificationVersion && notification.message.match(ghostSec43)) {
            // Treating "GHSA-9fgx-q25h-jxrg" notification as 4.3.3 because there's no way to detect version
            // from it's message. In the future we should consider having a separate field with version
            // coming with each notification
            notificationVersion = ['4.3.3'];
          }

          const ghostMajorMatch = ghostMajorRegEx.exec(notification.message);
          if (ghostMajorMatch && ghostMajorMatch.groups && ghostMajorMatch.groups.major) {
            notificationVersion = `${ghostMajorMatch.groups.major}.0.0`;
          } else if (notificationVersion) {
            notificationVersion = notificationVersion[0];
          }

          if (notificationVersion && blogVersion && semver.gt(notificationVersion, blogVersion)) {
            return true;
          } else {
            return false;
          }
        }
      }

      return !this.wasSeen(notification, user);
    });

    // Offer one release: the newest version, then the newest stored.
    const [release] = allNotifications
      .filter((notification) => notification.custom === false)
      .sort((a, b) => compareReleases(b, a));
    return allNotifications.filter((n) => n.custom !== false || n === release);
  }

  add({ notifications: sentNotifications }) {
    const notifications = sentNotifications.map(withBooleanCustom);
    for (const notification of notifications) {
      if (typeof notification.message !== 'string') {
        throw new errors.ValidationError({
          message: tpl(messages.invalidNotificationMessage),
        });
      }
    }

    const allNotifications = this.fetchAllNotifications();
    const notificationsToAdd = [];
    const byId = new Map(allNotifications.map((stored) => [stored.id, stored]));
    let changed = false;

    // Each notice is stored once per ID, so one sent twice, even in one batch, updates the first.
    for (const notification of notifications) {
      const hasId = notification.id !== undefined && notification.id !== null;
      const existing = hasId ? byId.get(notification.id) : undefined;
      if (existing) {
        changed = this.updateResent(existing, notification) || changed;
        continue;
      }

      const added = Object.assign(
        {
          dismissible: true,
          location: 'bottom',
          status: 'alert',
          createdAtVersion: ghostVersion.full,
        },
        notification,
        {
          id: notification.id ?? ObjectId().toHexString(),
          seen: false,
          addedAt: moment().toDate(),
        },
      );
      added.message = sanitizeMessage(added.message);
      byId.set(added.id, added);
      notificationsToAdd.push(added);
    }

    // A release replaces the stored ones, keeping any that is sent again.
    const sentReleaseIds = new Set(
      notifications.filter((n) => n.custom === false).map((n) => n.id),
    );
    if (sentReleaseIds.size) {
      const replaced = _.remove(
        allNotifications,
        (stored) => stored.custom === false && !sentReleaseIds.has(stored.id),
      );
      changed = changed || replaced.length > 0;
    }

    return {
      allNotifications,
      notificationsToAdd,
      changed: changed || notificationsToAdd.length > 0,
    };
  }

  /**
   * A notice sent again takes the versions it now covers, keeping its content and who dismissed
   * it. It was sent on this version, so one without versions applies to this one.
   *
   * @returns {boolean} whether anything changed
   */
  updateResent(stored, notification) {
    const sent = { ...notification, createdAtVersion: ghostVersion.full };
    let changed = false;
    for (const field of UPDATABLE_FIELDS) {
      if (Object.hasOwn(sent, field) && stored[field] !== sent[field]) {
        stored[field] = sent[field];
        changed = true;
      }
    }
    return changed;
  }

  /**
   *
   * @param {Object} options
   * @param {string} options.notificationId - UUID of the notification
   * @param {Object} options.user
   * @param {string} options.user.id
   *
   * @returns {Promise<Object[]>}
   */
  destroy({ notificationId, user }) {
    const allNotifications = this.fetchAllNotifications();

    const notificationToMarkAsSeen = allNotifications.find((notification) => {
      return notification.id === notificationId;
    });

    const notificationToMarkAsSeenIndex = allNotifications.findIndex((notification) => {
      return notification.id === notificationId;
    });

    if (notificationToMarkAsSeenIndex > -1 && !notificationToMarkAsSeen.dismissible) {
      return Promise.reject(
        new errors.NoPermissionError({
          message: tpl(messages.noPermissionToDismissNotif),
        }),
      );
    }

    if (notificationToMarkAsSeenIndex < 0) {
      return Promise.reject(
        new errors.NotFoundError({
          message: tpl(messages.notificationDoesNotExist),
        }),
      );
    }

    if (this.wasSeen(notificationToMarkAsSeen, user)) {
      return Promise.resolve();
    }

    // @NOTE: We don't remove the notifications, because otherwise we will receive them again from the service.
    allNotifications[notificationToMarkAsSeenIndex].seen = true;

    if (!allNotifications[notificationToMarkAsSeenIndex].seenBy) {
      allNotifications[notificationToMarkAsSeenIndex].seenBy = [];
    }

    allNotifications[notificationToMarkAsSeenIndex].seenBy.push(user.id);

    return allNotifications;
  }

  destroyAll() {
    const allNotifications = this.fetchAllNotifications();

    allNotifications.forEach((notification) => {
      // @NOTE: We don't remove the notifications, because otherwise we will receive them again from the service.
      notification.seen = true;
    });

    return allNotifications;
  }

  /**
   * Comparing to destroyAll method this one wipes out the notifications data!
   * It is only to be used in a situation when notifications data has been corrupted and
   * there's a need to self-heal. Wiping out notifications will fetch some of the notifications
   * again and repopulate the array with correct data.
   */
  async dangerousDestroyAll() {
    // Same default as defined in "default-settings.json"
    const defaultValue = '[]';

    return this.SettingsModel.edit(
      [
        {
          key: 'notifications',
          value: defaultValue,
        },
      ],
      { context: { internal: true } },
    );
  }
}

module.exports = Notifications;
