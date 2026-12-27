import assert from 'node:assert/strict';
import {
  rejectAuthorsRestrictedOrderFields,
  rejectNewslettersContentApiRestrictedOrderFields,
  rejectPagesContentApiRestrictedOrderFields,
  rejectPostsContentApiRestrictedOrderFields,
  rejectTagsRestrictedOrderFields,
  restrictAdminApiQueryOptions,
  validateAdminApiRestrictedOrderFields,
  withoutAuthorsContentApiRestrictedFields,
  withoutNewslettersContentApiRestrictedFields,
  withoutPagesContentApiRestrictedFields,
  withoutPostsContentApiRestrictedFields,
  withoutTagsContentApiRestrictedFields,
} from '../../../../../core/server/api/endpoints/utils/api-filter-utils';
import { type Step, parseCondition, refine } from '../../../../../core/server/lib/filters';

const kept = (without: Step, text: string) => refine(parseCondition(text), without)?.node;

describe('API filter utils', function () {
  it('removes secret fields from Content API filters and ordering at any depth', function () {
    for (const field of [
      'secret',
      'keys.SECRET',
      'authors.keys.secret',
      'client_secret',
      'apps.client_secret',
    ]) {
      assert.deepEqual(
        kept(withoutPostsContentApiRestrictedFields, `slug:news+(${field}:hidden,title:public)`),
        { $and: [{ slug: 'news' }, { $or: [{ title: 'public' }] }] },
      );
      assert.equal(
        rejectPostsContentApiRestrictedOrderFields(`${field} desc,slug asc`),
        'slug asc',
      );
    }
  });

  describe('author restrictions', function () {
    it('removes role filters through both relation names', function () {
      assert.deepEqual(
        kept(
          withoutAuthorsContentApiRestrictedFields,
          "roles.name:Owner+roles_users.role_id:'role-id'+slug:ghost",
        ),
        {
          $and: [{ slug: 'ghost' }],
        },
      );
    });

    it('removes restricted fields, repeated clauses, and schema aliases from ordering', function () {
      assert.equal(
        rejectAuthorsRestrictedOrderFields([
          'email desc',
          'name desc, last_seen asc',
          'mail desc',
          'word asc',
          'seen desc',
          'tatus asc',
          'slug asc',
        ]),
        'name desc,slug asc',
      );
    });
  });

  describe('post restrictions', function () {
    it('removes hidden staff, revision, metadata, and gated-body filters', function () {
      assert.deepEqual(
        kept(
          withoutPostsContentApiRestrictedFields,
          "published_by:'user-id'+post_revisions.author_id:'user-id'+post_revisions.lexical:'private draft'+email_only:true+html:'gated body'+locale:fr+newsletter_id:'newsletter-id'+show_title_and_feature_image:false+status:published",
        ),
        {
          $and: [{ status: 'published' }],
        },
      );
    });

    it('removes restricted post fields and schema aliases from ordering', function () {
      assert.equal(
        rejectPostsContentApiRestrictedOrderFields([
          'email_recipient_filter desc',
          'recipient_filter asc',
          'filter desc',
          'email_only desc',
          'locale desc',
          'newsletter_id desc',
          'published_by desc',
          'by asc',
          'show_title_and_feature_image desc',
          'lexical desc',
          'ical asc',
          'plaintext desc',
          'title asc',
        ]),
        'title asc',
      );
    });
  });

  describe('page restrictions', function () {
    it('removes fields hidden by the page serializer from filters and order aliases', function () {
      assert.deepEqual(
        kept(
          withoutPagesContentApiRestrictedFields,
          "posts_meta.email_subject:'private subject'+newsletter_id:'newsletter-id'+html:'gated body'+slug:'public-page'",
        ),
        {
          $and: [{ slug: 'public-page' }],
        },
      );

      assert.equal(
        rejectPagesContentApiRestrictedOrderFields([
          'email_subject desc',
          'subject asc',
          'newsletter_id desc',
          'title asc',
        ]),
        'title asc',
      );
    });
  });

  describe('tag restrictions', function () {
    it('removes hidden metadata while preserving public tag filters', function () {
      assert.deepEqual(
        kept(
          withoutTagsContentApiRestrictedFields,
          "created_at:>'2020-01-01'+tags.updated_at:<'2025-01-01'+tags.CREATED_AT:'2020-01-01'+parent_id:'private-parent-id'+tags.parent:'private-parent-id'+(updated_at:'2020-01-01',slug:news)+visibility:public",
        ),
        {
          $and: [{ $or: [{ slug: 'news' }] }, { visibility: 'public' }],
        },
      );
    });

    it('removes hidden metadata and suffix aliases from repeated order clauses', function () {
      assert.equal(
        rejectTagsRestrictedOrderFields([
          'created_at desc,tags.updated_at asc',
          'tags.CREATED_AT desc',
          'ated_at desc',
          'parent_id asc',
          'tags.parent desc',
          'nt_id asc',
          'name desc,slug asc',
          'visibility asc',
          'count.posts desc',
          'id asc',
        ]),
        'name desc,slug asc,visibility asc,count.posts desc,id asc',
      );
    });

    it('uses the default order when every requested clause is restricted', function () {
      assert.equal(rejectTagsRestrictedOrderFields('updated_at desc,nt_id asc'), undefined);
    });
  });

  describe('tag relation restrictions', function () {
    for (const { resource, without, order } of [
      {
        resource: 'post',
        without: withoutPostsContentApiRestrictedFields,
        order: rejectPostsContentApiRestrictedOrderFields,
      },
      {
        resource: 'page',
        without: withoutPagesContentApiRestrictedFields,
        order: rejectPagesContentApiRestrictedOrderFields,
      },
    ]) {
      it(`removes hidden tag paths while preserving public ${resource} filters`, function () {
        assert.deepEqual(
          kept(
            without,
            "tags.updated_at:>'2020-01-01'+tag.created_at:'2020-01-01'+primary_tag.parent_id:'private-parent-id'+tags.parent:'private-parent-id'+tags.UPDATED_AT:'2020-01-01'+created_at:>'2020-01-01'+updated_at:>'2020-01-01'+tag:news+tags:news+primary_tag:news+tags.slug:news+tags.visibility:public",
          ),
          {
            $and: [
              { created_at: { $gt: '2020-01-01' } },
              { updated_at: { $gt: '2020-01-01' } },
              { tag: 'news' },
              { tags: 'news' },
              { primary_tag: 'news' },
              { 'tags.slug': 'news' },
              { 'tags.visibility': 'public' },
            ],
          },
        );
      });

      it(`preserves ordering by public ${resource} timestamps`, function () {
        assert.equal(
          order('tags.updated_at desc,created_at asc,updated_at desc'),
          'created_at asc,updated_at desc',
        );
      });
    }
  });

  describe('newsletter restrictions', function () {
    it('allows only exact fields exposed by the Content API newsletter serializer', function () {
      assert.deepEqual(
        kept(
          withoutNewslettersContentApiRestrictedFields,
          "sender_email:'public@example.com'+newsletters.name:public+private.name:'not-a-reviewed-path'+sender_reply_to:'private@example.com'+footer_content:'private footer'",
        ),
        {
          $and: [{ sender_email: 'public@example.com' }, { 'newsletters.name': 'public' }],
        },
      );

      assert.equal(
        rejectNewslettersContentApiRestrictedOrderFields([
          'sender_reply_to desc',
          'reply_to asc',
          'name asc',
        ]),
        'name asc',
      );
    });
  });

  describe('validateAdminApiRestrictedOrderFields', function () {
    it('returns falsy and public order values unchanged', function () {
      assert.equal(validateAdminApiRestrictedOrderFields(undefined), undefined);
      assert.equal(validateAdminApiRestrictedOrderFields(''), '');
      assert.equal(validateAdminApiRestrictedOrderFields('name ASC'), 'name ASC');
      assert.equal(
        validateAdminApiRestrictedOrderFields('count.posts desc,name asc'),
        'count.posts desc,name asc',
      );
    });

    it('rejects a restricted field in any clause, direction or table prefix', function () {
      for (const order of [
        'password',
        'password ASC',
        'users.password DESC',
        'name asc,password desc',
        'invites.token ASC',
        'gift_link_token desc',
        'secret',
      ]) {
        assert.throws(() => validateAdminApiRestrictedOrderFields(order), {
          name: 'BadRequestError',
          message: 'Restricted fields cannot be used in order.',
        });
      }
    });

    it('matches restricted field names case-insensitively', function () {
      assert.throws(() => validateAdminApiRestrictedOrderFields('Users.Password DESC'), {
        name: 'BadRequestError',
      });
    });

    it('rejects suffix aliases that bookshelf-order resolves to a restricted column', function () {
      for (const order of [
        'word asc',
        'ssword desc',
        'oken asc',
        'en desc',
        'ecret asc',
        'link_token asc',
        '.token asc',
        'name asc,word desc',
      ]) {
        assert.throws(() => validateAdminApiRestrictedOrderFields(order), {
          name: 'BadRequestError',
          message: 'Restricted fields cannot be used in order.',
        });
      }
    });

    it('does not treat public columns as suffix aliases', function () {
      for (const order of [
        'id asc',
        'name asc',
        'slug desc',
        'email asc',
        'status asc',
        'role_id asc',
        'expires desc',
        'created_at desc',
        'users.name asc',
      ]) {
        assert.equal(validateAdminApiRestrictedOrderFields(order), order);
      }
    });

    it('rejects a restricted field supplied as a repeated order option', function () {
      assert.throws(() => validateAdminApiRestrictedOrderFields(['name asc', 'password desc']), {
        name: 'BadRequestError',
      });
    });
  });

  describe('restrictAdminApiQueryOptions', function () {
    it('passes a filter without restricted fields through unchanged', function () {
      const filter = parseCondition('status:draft+type:post');
      const options = restrictAdminApiQueryOptions({ filter, limit: 5 });

      assert.equal(options.filter, filter);
      assert.equal(options.limit, 5);
    });

    it('rejects every withheld column, not just password', function () {
      for (const field of ['token', 'invites.token', 'gift_link_token', 'secret']) {
        assert.throws(
          () =>
            restrictAdminApiQueryOptions({
              filter: parseCondition(`${field}:~^'guess'+status:sent`),
            }),
          {
            name: 'BadRequestError',
            message: 'Error parsing filter',
            context: `Filtering by ${field} is not allowed.`,
          },
        );
      }
    });

    it('rejects restricted fields anywhere in a filter path', function () {
      assert.throws(
        () =>
          restrictAdminApiQueryOptions({
            filter: parseCondition("status:draft,authors.password.hash:'guess'"),
          }),
        {
          name: 'BadRequestError',
          message: 'Error parsing filter',
          context: 'Filtering by authors.password.hash is not allowed.',
        },
      );
    });

    it('matches restricted field names case-insensitively', function () {
      assert.throws(
        () => restrictAdminApiQueryOptions({ filter: parseCondition("authors.Password:'guess'") }),
        {
          name: 'BadRequestError',
        },
      );
    });

    it('throws before querying when order references a restricted field', function () {
      assert.throws(() => restrictAdminApiQueryOptions({ order: 'password ASC' }), {
        name: 'BadRequestError',
        message: 'Restricted fields cannot be used in order.',
      });
    });

    it('leaves a public order clause untouched', function () {
      assert.equal(restrictAdminApiQueryOptions({ order: 'name ASC' }).order, 'name ASC');
    });
  });
});
