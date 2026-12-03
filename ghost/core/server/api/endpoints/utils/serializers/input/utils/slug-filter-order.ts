import type { Condition, ParsedFilter } from '../../../../../../lib/filters';

function isNode(value: unknown): value is ParsedFilter {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function listedSlugs(node: ParsedFilter): string[] | undefined {
  for (const [key, value] of Object.entries(node)) {
    if ((key === '$and' || key === '$or') && Array.isArray(value)) {
      for (const child of value) {
        const slugs = isNode(child) ? listedSlugs(child) : undefined;
        if (slugs) {
          return slugs;
        }
      }
    } else if (key.endsWith('slug') && isNode(value) && Array.isArray(value.$in)) {
      return value.$in.map(String);
    }
  }
  return undefined;
}

function slugFilterOrder(table: string, filter: Condition) {
  const orderSlugs = listedSlugs(filter.node);
  if (!orderSlugs) {
    return undefined;
  }
  return {
    sql: `CASE ${orderSlugs.map(() => `WHEN \`${table}\`.\`slug\` = ? THEN ?`).join(' ')} END ASC`,
    bindings: orderSlugs.flatMap((slug, index) => [slug, index]),
  };
}

module.exports = slugFilterOrder;
