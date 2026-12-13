import type { Controller, Frame } from '@tryghost/api-framework';
import { actingContext } from '../../lib/actor';
import type { Condition } from '../../lib/filters';
import { booted, requesterOf, changedForMembers } from '../../services/members-metafields';
import { fieldRoute, namespaceRoute } from '../../services/members-metafields/serializers';

interface MemberMetafieldOptions {
  namespace: string;
  key: string;
  filter?: Condition;
  context: unknown;
  [key: string]: unknown;
}

type ReadFrame = Frame<{
  options: MemberMetafieldOptions;
}>;

type WriteFrame = Frame<{
  // Ghost's API framework rejects a request whose body lacks a non-empty
  // `members_metafields` array before any handler runs, so `edit` can take element 0 without
  // checking.
  data: { members_metafields: unknown[] };
  options: MemberMetafieldOptions;
}>;

// Reading a definition needs no permission. A definition says only that the site collects
// a shoe size, and every signed-in member is already shown the whole list, so there is
// nothing here to keep from staff.

/**
 * Managing definitions takes the custom fields permission, checked the standard way, whichever
 * namespace the route names. Whether the party the request speaks for may manage that namespace is
 * the namespace's owner's to say, which the definitions service decides once the permission
 * allows the request, so a role without it learns nothing about which namespaces exist.
 */
const managing = (method: 'add' | 'edit' | 'destroy') => ({
  docName: 'member_custom_field',
  method,
});

const noCacheInvalidation = { cacheInvalidate: false };

const controller = {
  docName: 'members_metafields',

  browse: {
    headers: noCacheInvalidation,
    options: ['namespace', 'filter'],
    validation: { options: { namespace: { required: true } } },
    permissions: false,
    query(frame: ReadFrame) {
      return booted().definitions.browse(
        { ...namespaceRoute(frame.options), filter: frame.options.filter },
        requesterOf(frame.options.context),
      );
    },
  },

  read: {
    headers: noCacheInvalidation,
    options: ['namespace', 'key'],
    validation: { options: { namespace: { required: true }, key: { required: true } } },
    permissions: false,
    query(frame: ReadFrame) {
      const { namespace, key } = fieldRoute(frame.options);
      return booted().definitions.read(namespace, key, requesterOf(frame.options.context));
    },
  },

  // Reading the values members hold needs the permission to browse members, because the values
  // say something about the members who hold them.
  browseValues: {
    headers: noCacheInvalidation,
    options: ['namespace', 'key'],
    validation: { options: { namespace: { required: true }, key: { required: true } } },
    permissions: { docName: 'member', method: 'browse' },
    query(frame: ReadFrame) {
      return booted().values.heldValues(
        fieldRoute(frame.options),
        requesterOf(frame.options.context),
      );
    },
  },

  add: {
    statusCode: 201,
    headers: noCacheInvalidation,
    options: ['namespace'],
    validation: { options: { namespace: { required: true } } },
    permissions: managing('add'),
    query(frame: WriteFrame) {
      return booted().definitions.add(
        requesterOf(frame.options.context),
        actingContext(frame.options.context),
        namespaceRoute(frame.options).namespace,
        frame.data.members_metafields,
      );
    },
  },

  reorder: {
    headers: noCacheInvalidation,
    options: ['namespace'],
    validation: { options: { namespace: { required: true } } },
    permissions: managing('edit'),
    query(frame: WriteFrame) {
      return booted().definitions.reorder(
        requesterOf(frame.options.context),
        actingContext(frame.options.context),
        namespaceRoute(frame.options).namespace,
        frame.data.members_metafields,
      );
    },
  },

  edit: {
    headers: noCacheInvalidation,
    options: ['namespace', 'key'],
    validation: { options: { namespace: { required: true }, key: { required: true } } },
    permissions: managing('edit'),
    async query(frame: WriteFrame) {
      const field = fieldRoute(frame.options);
      const edited = await booted().definitions.edit(
        requesterOf(frame.options.context),
        actingContext(frame.options.context),
        field.namespace,
        field.key,
        frame.data.members_metafields[0],
      );
      // Tiers list to anyone the field a port writes into while members can read it, so the site's
      // cache is cleared when an edit starts or stops that for a field a port writes into.
      if (
        changedForMembers(booted().namespaces, edited) &&
        (await booted().bindings.isBound(field))
      ) {
        frame.setHeader('X-Cache-Invalidate', '/*');
      }
      return edited.next;
    },
  },

  destroy: {
    statusCode: 204,
    headers: noCacheInvalidation,
    options: ['namespace', 'key'],
    validation: { options: { namespace: { required: true }, key: { required: true } } },
    permissions: managing('destroy'),
    async query(frame: WriteFrame) {
      const field = fieldRoute(frame.options);
      // Deleting a field deletes its bindings, and tiers list to anyone a requirement only while
      // each of its ports is bound, so the site's cache is cleared when a port writes into it.
      // Checked before the delete takes the bindings with it.
      if (await booted().bindings.isBound(field)) {
        frame.setHeader('X-Cache-Invalidate', '/*');
      }
      await booted().definitions.destroy(
        requesterOf(frame.options.context),
        actingContext(frame.options.context),
        field.namespace,
        field.key,
      );
      return null;
    },
  },
} satisfies Controller<{
  browse: ReadFrame;
  read: ReadFrame;
  browseValues: ReadFrame;
  add: WriteFrame;
  reorder: WriteFrame;
  edit: WriteFrame;
  destroy: WriteFrame;
}>;

// The API framework loads this file with `require()`, so it exports CommonJS-style;
// `export default` would not be picked up.
module.exports = controller;
