import papaparse from 'papaparse';
import fs from 'fs-extra';

const errors = require('@tryghost/errors');
const tpl = require('@tryghost/tpl');

const messages = {
  invalidQuotes:
    'Row {row} of this file has a quotation mark that is unclosed or out of place. Please fix it and try again.',
};

// A parsed CSV row: raw string cells, keyed by (renamed) column. Parsing is mechanical;
// giving the columns meaning and coercing their values is the domain's job (the import
// schema).
export type Row = Record<string, string>;

// A column named after an Object.prototype member (toString, __proto__, ...) is unsafe
// as a key: writing it would shadow a method or reach the prototype.
function isSafeColumnName(name: string): boolean {
  return !(name in Object.prototype);
}

// headerMapping renames the CSV's headers to the columns they emit under; unmapped
// columns carry through under their own name, and one mapped to an empty target is
// dropped.
export default async function parse(
  path: string,
  headerMapping?: Record<string, string>,
): Promise<Row[]> {
  // Buffered rather than streamed: papaparse's stream mode drops results.errors, which
  // is the only sign that a stray quote has swallowed the rows after it.
  const content = await fs.readFile(path, 'utf8');
  // Unlike the stream mode, papaparse reads a final line break as one more, blank row.
  const csv = content.replace(/^\ufeff/, '').replace(/(\r\n|\n|\r)$/, '');
  const parsed = papaparse.parse<Record<string, unknown>>(csv, { header: true });

  const quoteError = parsed.errors.find((error) => error.type === 'Quotes');
  if (quoteError) {
    throw new errors.ValidationError({
      // The error counts rows from zero, header included
      message: tpl(messages.invalidQuotes, { row: (quoteError.row ?? 0) + 1 }),
    });
  }

  const rows: Row[] = [];

  for (const parsedRow of parsed.data) {
    const row: Row = {};

    for (const [header, value] of Object.entries(parsedRow)) {
      // papaparse gathers the overflow from a row carrying more
      // fields than there are headers under __parsed_extra, as an
      // array rather than a cell any mapping can name
      if (typeof value !== 'string') {
        continue;
      }

      // hasOwn, not `in`: a prototype-named header would otherwise match an
      // inherited method on the mapping and take a function as its mapped name.
      if (headerMapping && Object.hasOwn(headerMapping, header)) {
        if (!headerMapping[header]) {
          continue;
        }
        row[headerMapping[header]] = value;
      } else if (isSafeColumnName(header)) {
        row[header] = value;
      }
    }

    if (Object.keys(row).length) {
      rows.push(row);
    }
  }

  return rows;
}
