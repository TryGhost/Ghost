const ghostBookshelf = require('./base');
const { callerTransform, defaultTo } = require('../lib/filters');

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
    filterTransforms: [callerTransform, defaultTo({ deleted: false })],

    permittedOptions(methodName) {
      let options = ghostBookshelf.Model.permittedOptions.call(this, methodName);
      const validOptions = {
        findPage: ['selectRaw', 'whereRaw'],
      };

      if (validOptions[methodName]) {
        options = options.concat(validOptions[methodName]);
      }

      return options;
    },
  },
);

module.exports = {
  Mention: ghostBookshelf.model('Mention', Mention),
};
