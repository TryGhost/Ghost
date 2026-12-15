const gift = require('../../services/gifts');

/** @type {import('@tryghost/api-framework').Controller} */
module.exports = {
  docName: 'gifts',

  getRedeemable: {
    headers: {
      cacheInvalidate: false,
    },
    data: ['token'],
    validation: {
      data: {
        token: {
          type: 'string',
          required: true,
        },
      },
    },
    permissions: false,
    query(frame) {
      return gift.controller.getRedeemable(frame);
    },
  },

  // The buyer's delivery details page, opened from the private link in a
  // scheduled gift's receipt. The id and key come from the URL; the key is
  // checked in the controller. Named gift_id, as the framework refuses an `id`
  // in the wrong format itself: here that's a wrong link like any other.
  getDelivery: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['gift_id', 'key'],
    validation: {
      options: {
        gift_id: {
          required: true,
        },
        key: {
          required: true,
        },
      },
    },
    permissions: false,
    query(frame) {
      return gift.controller.getDelivery(frame);
    },
  },

  editDelivery: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['gift_id', 'key'],
    validation: {
      options: {
        gift_id: {
          required: true,
        },
        key: {
          required: true,
        },
      },
    },
    permissions: false,
    query(frame) {
      return gift.controller.editDelivery(frame);
    },
  },

  redeem: {
    statusCode: 200,
    headers: {
      cacheInvalidate: false,
    },
    data: ['token'],
    validation: {
      data: {
        token: {
          type: 'string',
          required: true,
        },
      },
    },
    permissions: false,
    query(frame) {
      return gift.controller.redeem(frame);
    },
  },
};
