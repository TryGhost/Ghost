import { TableImporter } from './table-importer';
import { faker } from '@faker-js/faker';
import { slugify } from '@tryghost/string';
import type { DatabaseDate } from '#support/database';
import type { Knex } from 'knex';

type Post = {
  id: string;
  published_at: DatabaseDate;
};

type Redirect = {
  id: string;
  from: string;
  to: string;
  post_id: string;
  created_at: DatabaseDate;
  updated_at: DatabaseDate;
};

class RedirectsImporter extends TableImporter<Redirect, Post> {
  static table = 'redirects';
  static dependencies = ['posts'];

  declare protected model: Post;
  declare quantity: number;
  declare amount: number;

  constructor(knex: Knex, transaction: Knex.Transaction) {
    super(RedirectsImporter.table, knex, transaction);
  }

  async import(quantity?: number): Promise<void> {
    const posts: Post[] = await this.transaction
      .select('id', 'published_at')
      .from('posts')
      .where('type', 'post')
      .andWhere('status', 'published');

    this.quantity = quantity !== undefined ? quantity / posts.length : 10;
    await this.importForEach(posts, this.quantity);
  }

  setReferencedModel(model: Post): void {
    this.model = model;

    // Reset the amount for each model
    this.amount = faker.number.int({
      min: 0,
      max: this.quantity,
    });
  }

  generate(): Redirect | undefined {
    if (this.amount <= 0) {
      return;
    }
    this.amount -= 1;
    return {
      id: this.fastFakeObjectId(),
      from: `/r/${faker.string.hexadecimal({ length: 8, prefix: '', casing: 'lower' })}`,
      to: `${faker.internet.url()}/${slugify(`${faker.word.adjective()} ${faker.word.noun()}`).toLowerCase()}`,
      post_id: this.model.id,
      created_at: this.model.published_at,
      updated_at: this.model.published_at,
    };
  }
}

module.exports = RedirectsImporter;
