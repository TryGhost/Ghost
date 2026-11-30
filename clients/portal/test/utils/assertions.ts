import type { getProductData, getProductsData } from '../../src/utils/fixtures-generator';

export function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error('Expected a value');
  }
  return value;
}

export function iframeDocument(frame: Element | null): Document {
  if (!(frame instanceof HTMLIFrameElement)) {
    throw new Error('Expected an iframe');
  }
  return required(frame.contentDocument);
}

export function selectElement(element: HTMLElement): HTMLSelectElement {
  if (!(element instanceof HTMLSelectElement)) {
    throw new Error('Expected a select element');
  }
  return element;
}

export function requestBody(options: RequestInit | undefined): string {
  if (typeof options?.body !== 'string') {
    throw new Error('Expected a string request body');
  }
  return options.body;
}

type FixtureProduct = ReturnType<typeof getProductsData>[number];
type PaidFixtureProduct = ReturnType<typeof getProductData>;

function hasPriceFields(product: FixtureProduct): product is PaidFixtureProduct {
  return 'monthlyPrice' in product && 'yearlyPrice' in product;
}

export function pricedProduct(product: FixtureProduct | undefined) {
  if (!product || !hasPriceFields(product)) {
    throw new Error('Expected a paid product');
  }
  return {
    ...product,
    monthlyPrice: required(product.monthlyPrice),
    yearlyPrice: required(product.yearlyPrice),
  };
}
