const ghostBookshelf = require('./base');
const { builder: f, defaultTo } = require('../lib/filters');

const Mention = ghostBookshelf.Model.extend(
  {
    tableName: 'mentions',
    defaults: {
      deleted: false,
      verified: false,
      revalidation_failure_count: 0,
    },
  },
  {
    filterTransforms: [defaultTo(f.eq('deleted', false))],
  },
);

module.exports = {
  Mention: ghostBookshelf.model('Mention', Mention),
};
