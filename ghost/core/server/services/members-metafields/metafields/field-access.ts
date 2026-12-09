import type { TableName } from '../../../data/schema/schema';
import { reaches, type FieldAccess } from './access';
import type { Namespaces } from './namespaces';
import { DbFieldAccess, STORED_ACCESS_COLUMNS, type FieldsTable } from './schema';

export function fieldAccess(
  tableName: TableName,
  namespaces: Pick<Namespaces, 'visible' | 'fieldLevel'>,
): FieldAccess {
  return {
    async readable(db, holds) {
      const visible = namespaces.visible(holds);
      if (visible.length === 0) {
        return [];
      }
      const rows = await db<FieldsTable>(tableName)
        .whereIn('namespace', visible)
        .select(STORED_ACCESS_COLUMNS);
      return rows.flatMap((row) => {
        const field = DbFieldAccess.safeParse(row);
        return field.success && reaches(namespaces.fieldLevel(holds, field.data), 'read')
          ? [{ namespace: field.data.namespace, key: field.data.key }]
          : [];
      });
    },
  };
}
