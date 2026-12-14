import { faker } from '@faker-js/faker';
import { TableImporter } from './table-importer';
import type { Knex } from 'knex';

type Post = {
  id: string;
};

type Tag = {
  id: string;
};

type PostTag = {
  id: string;
  post_id: string;
  tag_id: string;
  sort_order: number;
};

class PostsTagsImporter extends TableImporter<PostTag, Post> {
  static table = 'posts_tags';
  static dependencies = ['posts', 'tags'];

  declare protected model: Post;
  declare sortOrder: number;
  declare tags: Tag[];
  declare notIndex: number[];

  constructor(knex: Knex, transaction: Knex.Transaction) {
    super(PostsTagsImporter.table, knex, transaction);
    this.sortOrder = 0;
  }

  async import(quantity?: number): Promise<void> {
    const posts: Post[] = await this.transaction.select('id').from('posts').where('type', 'post');
    this.tags = await this.transaction.select('id').from('tags');

    await this.importForEach(
      posts,
      quantity !== undefined
        ? quantity / posts.length
        : () =>
            faker.number.int({
              min: 0,
              max: 3,
            }),
    );
  }

  setReferencedModel(model: Post): void {
    this.model = model;
    this.notIndex = [];
  }

  generate(): PostTag {
    const sortOrder = this.sortOrder;
    this.sortOrder = this.sortOrder + 1;
    let tagIndex = 0;
    do {
      tagIndex = faker.number.int(this.tags.length - 1);
    } while (this.notIndex.includes(tagIndex));
    this.notIndex.push(tagIndex);

    return {
      id: this.fastFakeObjectId(),
      post_id: this.model.id,
      tag_id: this.tags[tagIndex].id,
      sort_order: sortOrder,
    };
  }
}

module.exports = PostsTagsImporter;
