const errors = require('@tryghost/errors');
const { recordBookshelfAction } = require('../../../lib/action-log/action-log');
const { appInstallationIdFrom } = require('../../../lib/actor');

// An app acting for a user is recorded beside that user, the actor. Set last, so a model's own
// context can't stand in for it.
const setAppInstallation = (context, options) => {
  delete context.app_installation_id;
  const installationId = appInstallationIdFrom(options.context);
  if (installationId) {
    context.app_installation_id = installationId;
  }
};

/**
 * This plugin is used to add actions to the database. It backs the "audit log" feature we have in Ghost.
 *
 * The functions here are triggered by the `onCreated`, `onUpdated`, `onDeleted` functions in the `events`
 * plugin, with some extra ones for niche other events.
 *
 * @param {import('bookshelf')} Bookshelf
 */
module.exports = function (Bookshelf) {
  const ParentModel = Bookshelf.Model;

  /**
   * Insert an action into the database
   *
   * @param {Object} data - The data to insert
   * @param {Object} options - The options object
   */
  const insertAction = (data, options) => {
    // CASE: model does not support action for target event
    if (!data) {
      return;
    }

    if (!options.transacting) {
      throw new errors.IncorrectUsageError({ message: 'Action logging requires a transaction.' });
    }

    return recordBookshelfAction(options.transacting, data, Bookshelf.Model.generateId());
  };

  const actionForModel = (model, event, options) =>
    model.wasChanged() ? model.getAction?.(event, options) : undefined;

  const addAction = (model, event, options) =>
    insertAction(actionForModel(model, event, options), options);

  Bookshelf.Model = Bookshelf.Model.extend(
    {
      actionActor(options) {
        return this.actionsCollectCRUD && this.actionsResourceType ? this.getActor(options) : null;
      },

      // When a caller supplies a transaction, it owns rollback if the write rejects.
      withActionTransaction(options, write) {
        if (options?.transacting || !this.actionActor(options)) {
          return write(options);
        }

        // Use Bookshelf's transaction for standalone writes so existing model events still fire.
        return Bookshelf.transaction((transacting) => write({ ...options, transacting }));
      },

      save(key, value, options) {
        // Bookshelf also accepts `save(key, value, options)`.
        if (key === null || key === undefined || typeof key === 'object') {
          return this.withActionTransaction(value, (writeOptions) =>
            ParentModel.prototype.save.call(this, key, writeOptions),
          );
        }
        return this.withActionTransaction(options, (writeOptions) =>
          ParentModel.prototype.save.call(this, key, value, writeOptions),
        );
      },

      destroy(options) {
        return this.withActionTransaction(options, (writeOptions) =>
          ParentModel.prototype.destroy.call(this, writeOptions),
        );
      },

      /**
       * Constructs data to be stored in the database with info
       * on particular actions
       *
       * @param {string} event - The event that triggered the action
       * @param {Object} options - The options object
       * @returns {Object} The data to be stored in the database
       */
      getAction(event, options) {
        const actor = this.actionActor(options);
        if (!actor) {
          return;
        }

        const context = {
          action_name: options.actionName,
        };

        // Used to attach extra content to the action (ie. the key + group for settings changes)
        if (this.actionsExtraContext && Array.isArray(this.actionsExtraContext)) {
          for (const c of this.actionsExtraContext) {
            context[c] = this.get(c) || this.previous(c);
          }
        }

        const previousPrimaryName =
          this.previous('title') || this.previous('name') || this.previous('email');
        const currentPrimaryName = this.get('title') || this.get('name') || this.get('email');

        // Attach the primary name to the action (ie. the title or name of the model)
        if (event === 'deleted') {
          context.primary_name = previousPrimaryName;
        } else if (['added', 'edited'].includes(event)) {
          context.primary_name = currentPrimaryName || previousPrimaryName;
        }
        setAppInstallation(context, options);

        const data = {
          event,
          resource_id: this.id || this.previous('id'),
          resource_type: this.actionsResourceType,
          actor_id: actor.id,
          actor_type: actor.type,
        };

        if (context && Object.keys(context).length) {
          data.context = context;
        }

        return data;
      },

      addAction,
    },
    {
      addAction,
      recordAction: insertAction,

      /**
       * Add actions for bulk actions
       *
       * @param {string} event - The event that triggered the action
       * @param {number[]} ids - The ids of the models that were affected
       * @param {Object} options - The options object
       */
      async addActions(event, ids, options) {
        return insertAction(await this.actionForIds(event, ids, options), options);
      },

      async actionForIds(event, ids, options) {
        if (!ids.length || !this.prototype.actionActor(options)) {
          return;
        }

        if (ids.length === 1) {
          // Read the name before a delete, holding the row lock until the write.
          const model = await this.findOne(
            { [options.column ?? 'id']: ids[0] },
            {
              require: event !== 'deleted',
              forUpdate: event === 'deleted',
              transacting: options.transacting,
              context: { internal: true },
            },
          );
          return model ? actionForModel(model, event, options) : undefined;
        }

        return this.getBulkAction(event, ids.length, options);
      },

      /**
       * Constructs data for bulk actions to be stored in the database
       *
       * @param {string} event - The event that triggered the action
       * @param {number} count - The number of models that were affected
       * @param {Object} options - The options object
       * @returns {Object} The data to be stored in the database
       */
      getBulkAction(event, count, options) {
        const actor = this.prototype.actionActor(options);
        if (!actor) {
          return;
        }

        const context = {
          count,
          action_name: options.actionName,
          ...options.actionContext,
        };
        setAppInstallation(context, options);

        const data = {
          event,
          resource_id: null,
          resource_type: this.prototype.actionsResourceType,
          actor_id: actor.id,
          actor_type: actor.type,
        };

        if (context && Object.keys(context).length) {
          data.context = context;
        }

        return data;
      },
    },
  );
};
