const { mapKeyValues, mapQuery } = require('@tryghost/mongo-utils');
const ghostBookshelf = require('./base');

const statusAsActive = mapKeyValues({
  key: {
    from: 'status',
    to: 'active',
  },
  values: [
    {
      from: 'active',
      to: true,
    },
    {
      from: 'archived',
      to: false,
    },
  ],
});

const statusAndRedemptionTypeOnly = (filter) =>
  mapQuery(filter, function (value, key) {
    if (key !== 'status' && key !== 'redemption_type') {
      return;
    }

    return {
      [key]: value,
    };
  });

const Offer = ghostBookshelf.Model.extend(
  {
    tableName: 'offers',

    actionsCollectCRUD: true,
    actionsResourceType: 'offer',

    defaults: {
      redemption_type: 'signup',
    },

    product() {
      return this.belongsTo('Product', 'product_id', 'id');
    },
  },
  {
    filterTransforms: [statusAndRedemptionTypeOnly, statusAsActive],
  },
);

module.exports = {
  Offer: ghostBookshelf.model('Offer', Offer),
};
