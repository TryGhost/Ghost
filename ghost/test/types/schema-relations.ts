import { defineRelations, manyToMany, oneToOne } from '../../core/server/data/schema/relations';

export function tables() {
  defineRelations({
    // @ts-expect-error A relation belongs to a table of the schema.
    memberz: {
      labels: manyToMany('labels', {
        through: 'members_labels',
        from: 'member_id',
        to: 'label_id',
      }),
    },
  });
  defineRelations({
    members: {
      // @ts-expect-error A relation's target is a table of the schema.
      labels: manyToMany('labelz', {
        through: 'members_labels',
        from: 'member_id',
        to: 'label_id',
      }),
    },
  });
  defineRelations({
    members: {
      // @ts-expect-error A relation's join table is a table of the schema.
      labels: manyToMany('labels', {
        through: 'members_lables',
        from: 'member_id',
        to: 'label_id',
      }),
    },
  });
}

export function columns() {
  defineRelations({
    members: {
      // @ts-expect-error A join key is a column of the join table.
      labels: manyToMany('labels', { through: 'members_labels', from: 'memberid', to: 'label_id' }),
    },
  });
  defineRelations({
    members: {
      // @ts-expect-error A foreign key on the target is a column of the target.
      labels: manyToMany('labels', {
        through: 'members_labels',
        from: 'member_id',
        to: 'label_id',
        toForeign: 'labelid',
      }),
    },
  });
  defineRelations({
    // @ts-expect-error A one-to-one join key is a column of the target.
    members: { signups: oneToOne('members_created_events', { from: 'members_id' }) },
  });
}

export function foreignKeys() {
  defineRelations({
    members: {
      // @ts-expect-error `from` references the owning table when the schema says what it references.
      labels: manyToMany('labels', { through: 'members_labels', from: 'label_id', to: 'label_id' }),
    },
  });
  defineRelations({
    members: {
      // @ts-expect-error `to` references the target when the schema says what it references.
      labels: manyToMany('labels', {
        through: 'members_labels',
        from: 'member_id',
        to: 'member_id',
      }),
    },
  });
  defineRelations({
    // @ts-expect-error A one-to-one join key references the owning table.
    posts: { signups: oneToOne('members_created_events', { from: 'member_id' }) },
  });
}
