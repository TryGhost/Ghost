import { type Condition, isParsedFilter, statementsOf } from '../../../../../../lib/filters';

function listedSlugs(filter: Condition): string[] | undefined {
  for (const { key, value, negated } of statementsOf(filter)) {
    if (!negated && key.endsWith('slug') && isParsedFilter(value) && Array.isArray(value.$in)) {
      return value.$in.map(String);
    }
  }
  return undefined;
}

function slugFilterOrder(table: string, filter: Condition) {
  const orderSlugs = listedSlugs(filter);
  if (!orderSlugs) {
    return undefined;
  }
  return {
    sql: `CASE ${orderSlugs.map(() => `WHEN \`${table}\`.\`slug\` = ? THEN ?`).join(' ')} END ASC`,
    bindings: orderSlugs.flatMap((slug, index) => [slug, index]),
  };
}

module.exports = slugFilterOrder;
