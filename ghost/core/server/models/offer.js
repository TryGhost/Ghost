const ghostBookshelf = require('./base');
const { aliasValues, drop } = require('../lib/filters');

const statusAsActive = aliasValues({
  key: 'status',
  replacement: 'active',
  values: [
    { from: 'active', to: true },
    { from: 'archived', to: false },
  ],
});

const statusAndRedemptionTypeOnly = drop((key) => key !== 'status' && key !== 'redemption_type');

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
