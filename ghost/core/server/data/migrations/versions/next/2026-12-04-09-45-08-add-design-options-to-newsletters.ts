import { combineNonTransactionalMigrations, createAddColumnMigration } from '../../utils';
import type { ColumnDefinition } from '../../utils';

// Newsletter design options: a flat or card layout, the card's colour and corners, the content
// width, line spacing and divider style, and switches for the byline and the "View in browser"
// link. Every default is today's look, so the newsletters a site already has keep how they look
// and need no further migration. `wide` is the content width emails have today.
const addColumn = (column: string, definition: ColumnDefinition) =>
  createAddColumnMigration('newsletters', column, definition, { algorithm: 'auto' });

export default combineNonTransactionalMigrations(
  addColumn('layout', { type: 'string', maxlength: 50, nullable: false, defaultTo: 'flat' }),
  addColumn('card_color', { type: 'string', maxlength: 50, nullable: true }),
  addColumn('card_corners', {
    type: 'string',
    maxlength: 50,
    nullable: false,
    defaultTo: 'rounded',
  }),
  addColumn('content_width', {
    type: 'string',
    maxlength: 50,
    nullable: false,
    defaultTo: 'wide',
  }),
  addColumn('line_spacing', {
    type: 'string',
    maxlength: 50,
    nullable: false,
    defaultTo: 'default',
  }),
  addColumn('divider_style', { type: 'string', maxlength: 50, nullable: false, defaultTo: 'thin' }),
  addColumn('show_byline', { type: 'boolean', nullable: false, defaultTo: true }),
  addColumn('show_view_in_browser', { type: 'boolean', nullable: false, defaultTo: true }),
);
