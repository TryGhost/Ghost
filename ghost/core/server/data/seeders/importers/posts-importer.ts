import { faker } from '@faker-js/faker';
import { slugify } from '@tryghost/string';
import { luck } from '../utils/random';
import { TableImporter } from './table-importer';
import { toDatabaseDate } from '../../../lib/db-types/date';
import type { Knex } from 'knex';

type Newsletter = {
  id: string;
};

type Post = {
  id: string;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  uuid: string;
  comment_id: string | null;
  title: string;
  type: string;
  slug: string;
  status: string;
  visibility: string;
  lexical: string;
  html: string;
  plaintext: string;
  email_recipient_filter: string;
  newsletter_id: string | null;
};

class PostsImporter extends TableImporter<Post> {
  static table = 'posts';
  static dependencies = ['newsletters'];
  defaultQuantity = faker.number.int({
    min: 80,
    max: 120,
  });

  type = 'post';

  declare newsletters: Newsletter[];

  constructor(knex: Knex, transaction: Knex.Transaction) {
    super(PostsImporter.table, knex, transaction);
  }

  async import(quantity = this.defaultQuantity): Promise<void> {
    this.newsletters = await this.transaction
      .select('id')
      .from('newsletters')
      .orderBy('sort_order');

    await super.import(quantity);
  }

  generate(): Post {
    const title = faker.lorem.sentence();
    const content = faker.lorem
      .paragraphs(
        faker.number.int({
          min: 3,
          max: 10,
        }),
      )
      .split('\n');
    const twoYearsAgo = new Date();
    twoYearsAgo.setFullYear(twoYearsAgo.getFullYear() - 2);
    const twoWeeksFromNow = new Date();
    twoWeeksFromNow.setDate(twoWeeksFromNow.getDate() + 14);
    const timestamp = faker.date.between({ from: twoYearsAgo, to: twoWeeksFromNow });
    const currentTime = new Date();

    let status = 'published';
    if (timestamp > currentTime) {
      status = 'scheduled';
    }
    if (luck(5)) {
      status = 'draft';
    }
    if (this.type === 'page') {
      status = 'published';
    }

    const id = this.fastFakeObjectId();
    const visibility = luck(85) ? 'paid' : luck(10) ? 'members' : 'public';

    return {
      id,
      created_at: toDatabaseDate(timestamp),
      updated_at: toDatabaseDate(timestamp),
      published_at:
        status === 'published'
          ? toDatabaseDate(timestamp)
          : status === 'scheduled'
            ? toDatabaseDate(faker.date.soon({ days: 5, refDate: timestamp }))
            : null,
      uuid: faker.string.uuid(),
      comment_id: this.type === 'post' ? id : null,
      title: title,
      type: this.type,
      slug: `${slugify(title)}-${faker.string.numeric(3)}`,
      status,
      visibility,
      lexical: JSON.stringify({
        root: {
          children: content.map((paragraph) => ({
            children: [
              {
                detail: 0,
                format: 0,
                mode: 'normal',
                style: '',
                text: paragraph,
                type: 'extended-text',
                version: 1,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            type: 'paragraph',
            version: 1,
          })),
          direction: 'ltr',
          format: '',
          indent: 0,
          type: 'root',
          version: 1,
        },
      }),
      html: content.map((paragraph) => `<p>${paragraph}</p>`).join(''),
      plaintext: content.join('\n\n'),
      email_recipient_filter: 'all',
      newsletter_id:
        this.type === 'post' && status === 'published' && luck(90)
          ? visibility === 'paid'
            ? this.newsletters[0].id
            : this.newsletters[1].id
          : null,
    };
  }
}

module.exports = PostsImporter;
