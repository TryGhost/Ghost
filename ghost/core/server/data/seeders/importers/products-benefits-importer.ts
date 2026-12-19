import { TableImporter } from './table-importer';
import type { Knex } from 'knex';

type Product = {
  id: string;
  name: string;
};

type Benefit = {
  id: string;
};

type ProductBenefit = {
  id: string;
  product_id: string;
  benefit_id: string;
  sort_order: number;
};

class ProductsBenefitsImporter extends TableImporter<ProductBenefit, Product> {
  static table = 'products_benefits';
  static dependencies = ['benefits', 'products'];

  declare protected model: Product;
  declare benefits: Benefit[];
  declare sortOrder: number;
  declare benefitCount: number;

  constructor(knex: Knex, transaction: Knex.Transaction) {
    super(ProductsBenefitsImporter.table, knex, transaction);
  }

  async import(quantity?: number): Promise<void> {
    const products: Product[] = await this.transaction.select('id', 'name').from('products');
    this.benefits = await this.transaction.select('id').from('benefits');

    await this.importForEach(products, quantity !== undefined ? quantity / products.length : 5);
  }

  setReferencedModel(model: Product): void {
    this.model = model;

    this.sortOrder = 0;
    switch (this.model.name) {
      case 'Bronze':
        this.benefitCount = 1;
        break;
      case 'Silver':
        this.benefitCount = 3;
        break;
      case 'Gold':
        this.benefitCount = 5;
        break;
      case 'Free Preview':
        this.benefitCount = 0;
        break;
    }
  }

  generate(): ProductBenefit | null {
    if (this.sortOrder >= this.benefitCount) {
      // No more benefits than benefitCount
      return null;
    }
    const sortOrder = this.sortOrder;
    this.sortOrder = this.sortOrder + 1;
    return {
      id: this.fastFakeObjectId(),
      product_id: this.model.id,
      benefit_id: this.benefits[sortOrder].id,
      sort_order: sortOrder,
    };
  }
}

module.exports = ProductsBenefitsImporter;
