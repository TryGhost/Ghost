import { TableImporter } from './table-importer';
import type { Knex } from 'knex';

type Post = {
  id: string;
};

type Product = {
  id: string;
};

type PostProduct = {
  id: string;
  post_id: string;
  product_id: string;
  sort_order: number;
};

class PostsProductsImporter extends TableImporter<PostProduct, Post> {
  static table = 'posts_products';
  static dependencies = ['posts', 'products'];

  declare protected model: Post;
  declare products: Product[];
  declare sortOrder: number;

  constructor(knex: Knex, transaction: Knex.Transaction) {
    super(PostsProductsImporter.table, knex, transaction);
  }

  async import(quantity?: number): Promise<void> {
    const posts: Post[] = await this.transaction.select('id').from('posts').where('type', 'post');
    this.products = await this.transaction.select('id').from('products');

    await this.importForEach(posts, quantity !== undefined ? quantity / posts.length : 1);
  }

  setReferencedModel(model: Post): void {
    this.model = model;
    this.sortOrder = 0;
  }

  generate(): PostProduct {
    const sortOrder = this.sortOrder;
    this.sortOrder = this.sortOrder + 1;
    return {
      id: this.fastFakeObjectId(),
      post_id: this.model.id,
      product_id: this.products[sortOrder].id,
      sort_order: this.sortOrder,
    };
  }
}

module.exports = PostsProductsImporter;
