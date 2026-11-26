// DataGrip-like "Related Rows" navigation (DataGrip: F4 / Cmd+Down in the data editor):
// from the current row, go to rows it references (foreign keys) or rows referencing it (dependencies).

import type { TableInfo } from 'dbgate-types';

export interface RelatedRowsTarget {
  // references = the current row points to the target (FK), referencedBy = target rows point to the current row
  direction: 'references' | 'referencedBy';
  schemaName?: string;
  pureName: string;
  constraintName?: string;
  // baseName = column of the current table, refName = column of the target table
  columns: { baseName: string; refName: string; value: any }[];
}

export function getRelatedRowsTargets(table: TableInfo, rowData: any): RelatedRowsTarget[] {
  if (!table || !rowData) return [];
  const res: RelatedRowsTarget[] = [];

  const add = (direction: RelatedRowsTarget['direction'], fk, columns: { baseName: string; refName: string }[]) => {
    const values = columns.map(col => rowData[col.baseName]);
    // NULL foreign key means there is no related row; undefined means the column is not loaded
    if (values.some(x => x == null)) return;
    res.push({
      direction,
      schemaName: direction == 'references' ? fk.refSchemaName : fk.schemaName,
      pureName: direction == 'references' ? fk.refTableName : fk.pureName,
      constraintName: fk.constraintName,
      columns: columns.map((col, index) => ({ ...col, value: values[index] })),
    });
  };

  for (const fk of table.foreignKeys || []) {
    add(
      'references',
      fk,
      fk.columns.map(col => ({ baseName: col.columnName, refName: col.refColumnName }))
    );
  }
  for (const fk of table.dependencies || []) {
    add(
      'referencedBy',
      fk,
      fk.columns.map(col => ({ baseName: col.refColumnName, refName: col.columnName }))
    );
  }
  return res;
}

/** When the current cell is a foreign key column, DataGrip jumps directly to the referenced row. */
export function findTargetForColumn(targets: RelatedRowsTarget[], columnName: string): RelatedRowsTarget {
  const matching = targets.filter(
    x => x.direction == 'references' && x.columns.some(col => col.baseName == columnName)
  );
  return matching.length == 1 ? matching[0] : null;
}

export function formatRelatedRowsTarget(target: RelatedRowsTarget) {
  const condition = target.columns.map(col => `${col.refName} = ${formatValue(col.value)}`).join(', ');
  return `${target.direction == 'references' ? '→' : '←'} ${target.pureName} (${condition})`;
}

function formatValue(value) {
  if (typeof value == 'string') return value.length > 40 ? `'${value.slice(0, 40)}…'` : `'${value}'`;
  if (value?.$oid) return value.$oid;
  if (value?.$bigint) return value.$bigint;
  if (value?.$decimal) return value.$decimal;
  return String(value);
}
