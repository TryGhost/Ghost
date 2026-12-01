const errors = require('@tryghost/errors');
const ghostBookshelf = require('./base');

const MemberClickEvent = ghostBookshelf.Model.extend(
  {
    tableName: 'members_click_events',

    link() {
      return this.belongsTo('Redirect', 'redirect_id');
    },

    member() {
      return this.belongsTo('Member', 'member_id', 'id');
    },

    /**
     * Adds the common table expressions in `options.cte` to the query and selects from
     * `options.from` in place of the click events table, as the activity feed's aggregated clicks
     * do. The custom query runs before the filter compiles, so the filter names its columns by the
     * table the query selects from.
     */
    customQuery(qb, options) {
      for (const { name, query } of options.cte ?? []) {
        qb.with(name, qb.client.raw(query));
      }
      if (options.from) {
        qb.from(options.from);
      }
    },

    filterExpansions: function filterExpansions() {
      const expansions = [
        {
          key: 'post_id',
          replacement: 'link.post_id',
        },
      ];

      return expansions;
    },

    filterRelations(options) {
      if (options && options.filterRelations === false) {
        return {};
      }
      return {
        link: {
          // Mongo-knex doesn't support belongsTo relations
          tableName: 'redirects',
          tableNameAs: 'link',
          type: 'manyToMany',
          joinTable: 'members_click_events',
          joinFrom: 'id',
          joinTo: 'redirect_id',
        },
      };
    },
  },
  {
    async edit() {
      throw new errors.IncorrectUsageError({ message: 'Cannot edit MemberClickEvent' });
    },

    async destroy() {
      throw new errors.IncorrectUsageError({ message: 'Cannot destroy MemberClickEvent' });
    },

    permittedOptions(methodName) {
      let options = ghostBookshelf.Model.permittedOptions.call(this, methodName);
      const validOptions = {
        findPage: ['selectRaw', 'whereRaw', 'cte', 'from', 'filterRelations'],
      };

      if (validOptions[methodName]) {
        options = options.concat(validOptions[methodName]);
      }

      return options;
    },
  },
);

module.exports = {
  MemberClickEvent: ghostBookshelf.model('MemberClickEvent', MemberClickEvent),
};
