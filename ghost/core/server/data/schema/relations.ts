import type schema from './schema';
import type { TableName } from './schema';

type Schema = typeof schema;

export type Column<Table extends TableName> = Exclude<keyof Schema[Table], `@@${string}`> & string;

type AnyColumn<Table extends TableName> = Table extends TableName ? Column<Table> : never;

type ReferenceOf<
  Table extends TableName,
  Name extends keyof Schema[Table],
> = Schema[Table][Name] extends {
  readonly references: infer Reference extends string;
}
  ? Reference
  : never;

type ColumnReferencing<
  Table extends TableName,
  Referenced extends TableName,
> = Table extends TableName
  ? {
      [Name in Column<Table>]: [ReferenceOf<Table, Name>] extends [never]
        ? Name
        : ReferenceOf<Table, Name> extends `${Referenced}.${string}`
          ? Name
          : never;
    }[Column<Table>]
  : never;

type TableOf<Value> = Value extends TableName ? Value : TableName;

export interface ManyToMany {
  readonly type: 'manyToMany';
  readonly target: string;
  readonly through: string;
  readonly from: string;
  readonly to: string;
  readonly toForeign?: string;
  readonly as?: string;
  readonly joinType?: string;
}

export interface OneTo {
  readonly type: 'oneToOne' | 'oneToMany';
  readonly target: string;
  readonly from: string;
  readonly as?: string;
}

export type SchemaRelation = ManyToMany | OneTo;

interface CheckedManyToMany<
  Owner extends TableName,
  Target extends TableName,
  Through extends TableName,
> extends ManyToMany {
  readonly target: Target;
  readonly through: Through;
  readonly from: ColumnReferencing<Through, Owner>;
  readonly to: ColumnReferencing<Through, Target>;
  readonly toForeign?: AnyColumn<Target>;
}

interface CheckedOneTo<Owner extends TableName, Target extends TableName> extends OneTo {
  readonly target: Target;
  readonly from: ColumnReferencing<Target, Owner>;
}

type Checked<Owner extends TableName, Relation> = Relation extends {
  readonly type: 'manyToMany';
  readonly target: infer Target;
  readonly through: infer Through;
}
  ? CheckedManyToMany<Owner, TableOf<Target>, TableOf<Through>>
  : Relation extends { readonly type: 'oneToOne' | 'oneToMany'; readonly target: infer Target }
    ? CheckedOneTo<Owner, TableOf<Target>>
    : SchemaRelation;

export function manyToMany<
  const Target extends string,
  const Options extends Omit<ManyToMany, 'type' | 'target'>,
>(
  target: Target,
  options: Options,
): { readonly type: 'manyToMany'; readonly target: Target } & Options {
  return { type: 'manyToMany', target, ...options };
}

export function oneToOne<
  const Target extends string,
  const Options extends Omit<OneTo, 'type' | 'target'>,
>(
  target: Target,
  options: Options,
): { readonly type: 'oneToOne'; readonly target: Target } & Options {
  return { type: 'oneToOne', target, ...options };
}

export function oneToMany<
  const Target extends string,
  const Options extends Omit<OneTo, 'type' | 'target'>,
>(
  target: Target,
  options: Options,
): { readonly type: 'oneToMany'; readonly target: Target } & Options {
  return { type: 'oneToMany', target, ...options };
}

export function defineRelations<
  const Relations extends {
    readonly [Owner in keyof Relations]: Owner extends TableName
      ? { readonly [Name in keyof Relations[Owner]]: Checked<Owner, Relations[Owner][Name]> }
      : never;
  },
>(relations: Relations): Relations {
  return relations;
}

export const relations = defineRelations({
  members: {
    labels: manyToMany('labels', { through: 'members_labels', from: 'member_id', to: 'label_id' }),
    products: manyToMany('products', {
      through: 'members_products',
      from: 'member_id',
      to: 'product_id',
    }),
    newsletters: manyToMany('newsletters', {
      through: 'members_newsletters',
      from: 'member_id',
      to: 'newsletter_id',
    }),
    subscriptions: manyToMany('members_stripe_customers_subscriptions', {
      as: 'subscriptions',
      through: 'members_current_subscription',
      from: 'member_id',
      to: 'subscription_id',
      toForeign: 'id',
    }),
    signups: oneToOne('members_created_events', { as: 'signups', from: 'member_id' }),
    conversions: oneToOne('members_subscription_created_events', {
      as: 'conversions',
      from: 'member_id',
    }),
    clicked_links: manyToMany('redirects', {
      as: 'clicked_links',
      through: 'members_click_events',
      from: 'member_id',
      to: 'redirect_id',
    }),
    emails: manyToMany('emails', {
      as: 'emails',
      through: 'email_recipients',
      from: 'member_id',
      to: 'email_id',
    }),
    feedback: oneToOne('members_feedback', { as: 'feedback', from: 'member_id' }),
    offer_redemptions: oneToOne('offer_redemptions', { from: 'member_id' }),
  },
  users: {
    roles: manyToMany('roles', { through: 'roles_users', from: 'user_id', to: 'role_id' }),
  },
  posts: {
    tags: manyToMany('tags', { through: 'posts_tags', from: 'post_id', to: 'tag_id' }),
    authors: manyToMany('users', {
      as: 'authors',
      through: 'posts_authors',
      from: 'post_id',
      to: 'author_id',
    }),
    posts_meta: oneToOne('posts_meta', { from: 'post_id' }),
    post_revisions: oneToMany('post_revisions', { from: 'post_id' }),
  },
  // Mongo-knex doesn't support belongsTo relations, so a row's own foreign key is joined as a
  // many-to-many through the row's own table.
  members_click_events: {
    link: manyToMany('redirects', {
      as: 'link',
      through: 'members_click_events',
      from: 'id',
      to: 'redirect_id',
    }),
  },
  members_paid_subscription_events: {
    subscriptionCreatedEvent: manyToMany('members_subscription_created_events', {
      as: 'subscriptionCreatedEvent',
      through: 'members_paid_subscription_events',
      from: 'id',
      to: 'subscription_id',
      toForeign: 'subscription_id',
    }),
  },
  members_created_events: {
    subscriptionCreatedEvent: manyToMany('members_subscription_created_events', {
      as: 'subscriptionCreatedEvent',
      through: 'members_created_events',
      from: 'id',
      to: 'batch_id',
      toForeign: 'batch_id',
      joinType: 'leftJoin',
    }),
  },
  email_recipients: {
    email: manyToMany('emails', {
      as: 'email',
      through: 'email_recipients',
      from: 'id',
      to: 'email_id',
    }),
  },
  email_spam_complaint_events: {
    email: manyToMany('emails', {
      as: 'email',
      through: 'email_spam_complaint_events',
      from: 'id',
      to: 'email_id',
    }),
  },
});
