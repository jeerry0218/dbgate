// DataGrip-like SQL editor helpers: identifier resolution (go to declaration, quick documentation),
// "Expand column list" for SELECT * and foreign-key based JOIN suggestions.
// Everything here is pure (no Ace, no Svelte), so it can be reused by the editor and by code completion.

import _ from 'lodash';
import type { ColumnInfo, TableInfo } from 'dbgate-types';
import analyseQuerySources from './analyseQuerySources';

export type SqlObjectTypeField = 'tables' | 'views' | 'matviews' | 'procedures' | 'functions';

const NAVIGABLE_OBJECT_TYPES: SqlObjectTypeField[] = ['tables', 'views', 'matviews', 'procedures', 'functions'];
const COLUMN_SOURCE_TYPES: SqlObjectTypeField[] = ['tables', 'views', 'matviews'];

// keywords after which an identifier denotes a database object, not a column
const OBJECT_POSITION_KEYWORDS = ['FROM', 'JOIN', 'UPDATE', 'INTO', 'TABLE', 'EXEC', 'EXECUTE', 'CALL'];

export interface ResolvedSqlObject {
  objectTypeField: SqlObjectTypeField;
  object: any;
  column?: ColumnInfo;
}

export interface QuerySourceObject extends ResolvedSqlObject {
  // name as written in the query (without schema)
  name: string;
  alias?: string;
}

export interface SqlIdentifierAtPosition {
  // unquoted parts of a qualified name, eg. ['dbo', 'Customers', 'Name']
  parts: string[];
  // index of the part under the cursor
  partIndex: number;
  // column range of the whole qualified name
  start: number;
  end: number;
  // column range of the part under the cursor
  partStart: number;
  partEnd: number;
  // upper-cased plain word before the qualified name (eg. FROM), if any
  precedingWord?: string;
}

interface LineToken {
  kind: 'identifier' | 'dot' | 'other';
  start: number;
  end: number;
  value?: string;
  quoted?: boolean;
}

const IDENTIFIER_START = /[A-Za-z_\u00C0-\uFFFF]/;
const IDENTIFIER_CHAR = /[A-Za-z0-9_$\u00C0-\uFFFF]/;
const QUOTE_PAIRS = { '"': '"', '`': '`', '[': ']' };

function tokenizeLine(line: string): LineToken[] {
  const tokens: LineToken[] = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch == '-' && line[i + 1] == '-') {
      tokens.push({ kind: 'other', start: i, end: line.length });
      break;
    }
    if (ch == "'") {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] == "'") {
          if (line[j + 1] == "'") {
            j += 2;
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      tokens.push({ kind: 'other', start: i, end: j });
      i = j;
      continue;
    }
    const closing = QUOTE_PAIRS[ch];
    if (closing) {
      const j = line.indexOf(closing, i + 1);
      if (j > i + 1) {
        tokens.push({ kind: 'identifier', start: i, end: j + 1, value: line.slice(i + 1, j), quoted: true });
        i = j + 1;
        continue;
      }
      tokens.push({ kind: 'other', start: i, end: i + 1 });
      i += 1;
      continue;
    }
    if (IDENTIFIER_START.test(ch)) {
      let j = i + 1;
      while (j < line.length && IDENTIFIER_CHAR.test(line[j])) j += 1;
      tokens.push({ kind: 'identifier', start: i, end: j, value: line.slice(i, j) });
      i = j;
      continue;
    }
    if (ch == '.') {
      tokens.push({ kind: 'dot', start: i, end: i + 1 });
      i += 1;
      continue;
    }
    if (!/\s/.test(ch)) {
      tokens.push({ kind: 'other', start: i, end: i + 1 });
    }
    i += 1;
  }
  return tokens;
}

/** Finds a (possibly qualified) identifier at the given column of a single line. */
export function findSqlIdentifierAt(line: string, column: number): SqlIdentifierAtPosition | null {
  const tokens = tokenizeLine(line || '');
  let index = tokens.findIndex(t => t.kind == 'identifier' && t.start <= column && column < t.end);
  if (index < 0) index = tokens.findIndex(t => t.kind == 'identifier' && t.end == column);
  if (index < 0) return null;

  let first = index;
  while (first >= 2 && tokens[first - 1].kind == 'dot' && tokens[first - 2].kind == 'identifier') first -= 2;
  let last = index;
  while (last + 2 < tokens.length && tokens[last + 1].kind == 'dot' && tokens[last + 2].kind == 'identifier') {
    last += 2;
  }

  const identifierTokens: LineToken[] = [];
  for (let i = first; i <= last; i += 2) identifierTokens.push(tokens[i]);

  const before = tokens[first - 1];
  return {
    parts: identifierTokens.map(t => t.value),
    partIndex: (index - first) / 2,
    start: tokens[first].start,
    end: tokens[last].end,
    partStart: tokens[index].start,
    partEnd: tokens[index].end,
    precedingWord: before?.kind == 'identifier' && !before.quoted ? before.value.toUpperCase() : undefined,
  };
}

function equalsCi(a: string, b: string) {
  return (a || '').toLowerCase() == (b || '').toLowerCase();
}

function findObjects(
  dbinfo,
  name: string,
  schemaName: string = undefined,
  types: SqlObjectTypeField[] = NAVIGABLE_OBJECT_TYPES
): ResolvedSqlObject[] {
  const res: ResolvedSqlObject[] = [];
  for (const objectTypeField of types) {
    for (const object of dbinfo?.[objectTypeField] || []) {
      if (!equalsCi(object.pureName, name)) continue;
      if (schemaName != null && !equalsCi(object.schemaName, schemaName)) continue;
      res.push({ objectTypeField, object });
    }
  }
  return res;
}

function pickBest(candidates: ResolvedSqlObject[], name: string, defaultSchema: string): ResolvedSqlObject {
  if (candidates.length == 0) return null;
  return _.sortBy(candidates, [
    x => (x.object.pureName == name ? 0 : 1),
    x => (defaultSchema && x.object.schemaName == defaultSchema ? 0 : 1),
  ])[0];
}

function findObject(dbinfo, name, schemaName, defaultSchema, types = NAVIGABLE_OBJECT_TYPES) {
  return pickBest(findObjects(dbinfo, name, schemaName, types), name, defaultSchema);
}

function findColumn(object, columnName: string): ColumnInfo {
  return (object?.columns || []).find(x => equalsCi(x.columnName, columnName));
}

/** Tables and views referenced in FROM / JOIN / UPDATE ... clauses, resolved against the database model. */
export function resolveQuerySources(sql: string, dbinfo, defaultSchema: string = undefined): QuerySourceObject[] {
  if (!dbinfo) return [];
  const names = _.flatten(COLUMN_SOURCE_TYPES.map(field => (dbinfo[field] || []).map(x => x.pureName)));
  return analyseQuerySources(sql || '', names)
    .map(src => {
      const found = findObject(dbinfo, src.name, undefined, defaultSchema, COLUMN_SOURCE_TYPES);
      return found ? { ...found, name: src.name, alias: src.alias } : null;
    })
    .filter(x => x != null);
}

function findSourceByQualifier(sources: QuerySourceObject[], qualifier: string) {
  return (
    sources.find(x => x.alias && equalsCi(x.alias, qualifier)) ||
    sources.find(x => !x.alias && equalsCi(x.name, qualifier)) ||
    sources.find(x => equalsCi(x.name, qualifier))
  );
}

/**
 * Resolves the identifier under the cursor to a database object or column.
 * @param sql text of the statement the identifier belongs to (used for aliases and FROM sources)
 */
export function resolveSqlIdentifier(
  identifier: SqlIdentifierAtPosition,
  dbinfo,
  sql: string,
  defaultSchema: string = undefined
): ResolvedSqlObject | null {
  if (!identifier || !dbinfo) return null;
  const parts = identifier.parts.slice(0, identifier.partIndex + 1);
  const name = parts[parts.length - 1];
  const sources = resolveQuerySources(sql, dbinfo, defaultSchema);

  if (parts.length == 1) {
    const aliased = sources.find(x => x.alias && equalsCi(x.alias, name));
    if (aliased) return { objectTypeField: aliased.objectTypeField, object: aliased.object };

    const isObjectPosition = OBJECT_POSITION_KEYWORDS.includes(identifier.precedingWord);
    const column = () => {
      for (const source of sources) {
        const col = findColumn(source.object, name);
        if (col) return { objectTypeField: source.objectTypeField, object: source.object, column: col };
      }
      return null;
    };

    if (!isObjectPosition) {
      const res = column();
      if (res) return res;
    }
    return findObject(dbinfo, name, undefined, defaultSchema) || (isObjectPosition ? null : column());
  }

  const qualifier = parts[parts.length - 2];

  const source = findSourceByQualifier(sources, qualifier);
  if (source) {
    const col = findColumn(source.object, name);
    if (col) return { objectTypeField: source.objectTypeField, object: source.object, column: col };
  }

  const inSchema = findObject(dbinfo, name, qualifier, defaultSchema);
  if (inSchema) return inSchema;

  // table.column or schema.table.column where the table is not part of the FROM clause
  const schemaName = parts.length >= 3 ? parts[parts.length - 3] : undefined;
  const table = findObject(dbinfo, qualifier, schemaName, defaultSchema, COLUMN_SOURCE_TYPES);
  const col = findColumn(table?.object, name);
  if (col) return { ...table, column: col };

  return null;
}

// --------------------------------------------------------------------------------------------
// identifier quoting

export function quoteIdentifierIfNeeded(name: string, driver?: { engine?: string; dialect?: any }) {
  const engine = driver?.engine || '';
  let plain = /^[A-Za-z_][A-Za-z0-9_]*$/;
  // PostgreSQL folds unquoted names to lower case, Oracle to upper case
  if (/postgres|redshift|cockroach/i.test(engine)) plain = /^[a-z_][a-z0-9_]*$/;
  if (/oracle/i.test(engine)) plain = /^[A-Z_][A-Z0-9_$#]*$/;
  if (plain.test(name) || !driver?.dialect?.quoteIdentifier) return name;
  return driver.dialect.quoteIdentifier(name);
}

// --------------------------------------------------------------------------------------------
// Expand column list (SELECT * -> SELECT a, b, c)

export interface StarAtPosition {
  // offset range of "*" or "alias.*"
  start: number;
  end: number;
  qualifier?: string;
}

const STAR_QUALIFIER_REGEX = /([A-Za-z_\u00C0-\uFFFF][A-Za-z0-9_$\u00C0-\uFFFF]*|"[^"]+"|`[^`]+`|\[[^\]]+\])\s*\.\s*$/;

function unquoteIdentifier(name: string) {
  const match = name.match(/^["`[](.*)["`\]]$/);
  return match ? match[1] : name;
}

/** Finds "*" or "alias.*" in a SELECT list at (or right next to) the given offset. */
export function findExpandableStar(text: string, offset: number): StarAtPosition | null {
  if (!text) return null;
  let starPos = -1;
  if (text[offset] == '*') starPos = offset;
  else if (text[offset - 1] == '*') starPos = offset - 1;
  else {
    // cursor placed on the qualifier of "alias.*"
    const after = text.slice(offset).match(/^[A-Za-z0-9_$"`\]\u00C0-\uFFFF]*\s*\.\s*\*/);
    if (after) starPos = offset + after[0].length - 1;
  }
  if (starPos < 0) return null;

  let start = starPos;
  let qualifier: string = undefined;
  const qualifierMatch = text.slice(Math.max(0, starPos - 256), starPos).match(STAR_QUALIFIER_REGEX);
  if (qualifierMatch) {
    qualifier = qualifierMatch[1];
    start = starPos - qualifierMatch[0].length;
  }

  const before = text.slice(0, start).trimEnd();
  const after = text.slice(starPos + 1).trimStart();
  const validBefore =
    /,$/.test(before) || /\b(select|distinct|all)$/i.test(before) || /\btop\s*\(?\s*\d+\s*\)?$/i.test(before);
  const validAfter = after == '' || /^[,;]/.test(after) || /^from\b/i.test(after);
  if (!validBefore || !validAfter) return null;

  return { start, end: starPos + 1, qualifier };
}

/** Returns comma separated column list replacing the star, or null when sources are unknown. */
export function buildExpandedColumnList(
  star: StarAtPosition,
  sources: QuerySourceObject[],
  quote: (name: string) => string = x => x
): string | null {
  if (star.qualifier) {
    const source = findSourceByQualifier(sources, unquoteIdentifier(star.qualifier));
    const columns = source?.object?.columns || [];
    if (columns.length == 0) return null;
    return columns.map(col => `${star.qualifier}.${quote(col.columnName)}`).join(', ');
  }

  if (sources.length == 0) return null;
  const qualify = sources.length > 1 || sources.some(x => x.alias);
  const columns = _.flatten(
    sources.map(source =>
      (source.object.columns || []).map(col =>
        qualify ? `${source.alias || source.name}.${quote(col.columnName)}` : quote(col.columnName)
      )
    )
  );
  return columns.length > 0 ? columns.join(', ') : null;
}

// --------------------------------------------------------------------------------------------
// Foreign key based JOIN suggestions

export function createTableShortcut(name: string) {
  return (_.upperFirst(_.camelCase(name)).match(/[A-Z]/g) || []).join('').toLowerCase();
}

interface ForeignKeyLink {
  target: TableInfo;
  // pairs of [column in the source table, column in the target table]
  columns: { sourceColumn: string; targetColumn: string }[];
}

function sameObject(a, b) {
  return a && b && equalsCi(a.pureName, b.pureName) && (a.schemaName || '') == (b.schemaName || '');
}

function getForeignKeyLinks(table: TableInfo, dbinfo): ForeignKeyLink[] {
  const findTable = (pureName, schemaName) =>
    (dbinfo?.tables || []).find(x => x.pureName == pureName && (!schemaName || x.schemaName == schemaName));
  const res: ForeignKeyLink[] = [];
  for (const fk of table?.foreignKeys || []) {
    const target = findTable(fk.refTableName, fk.refSchemaName);
    if (!target) continue;
    res.push({
      target,
      columns: fk.columns.map(x => ({ sourceColumn: x.columnName, targetColumn: x.refColumnName })),
    });
  }
  for (const fk of table?.dependencies || []) {
    const target = findTable(fk.pureName, fk.schemaName);
    if (!target) continue;
    res.push({
      target,
      columns: fk.columns.map(x => ({ sourceColumn: x.refColumnName, targetColumn: x.columnName })),
    });
  }
  return res;
}

export interface JoinSuggestionOptions {
  quote?: (name: string) => string;
  useAliases?: boolean;
  upperCaseKeywords?: boolean;
  defaultSchema?: string;
}

export interface JoinSuggestion {
  // plain text used for filtering and displaying in the completion popup
  caption: string;
  // text inserted into the editor
  value: string;
}

function createUniqueAlias(name: string, usedNames: string[]) {
  const base = createTableShortcut(name) || 't';
  let alias = base;
  let index = 1;
  while (usedNames.some(x => equalsCi(x, alias))) {
    alias = `${base}${index}`;
    index += 1;
  }
  return alias;
}

function formatJoinCondition(
  left: string,
  right: string,
  columns: { sourceColumn: string; targetColumn: string }[],
  quote: (name: string) => string,
  andKeyword: string
) {
  return columns
    .map(x => `${left}.${quote(x.targetColumn)} = ${right}.${quote(x.sourceColumn)}`)
    .join(` ${andKeyword} `);
}

/**
 * Suggestions for the table after JOIN, including the ON condition,
 * eg. "orders o ON o.customer_id = c.id" for "FROM customers c JOIN |".
 */
export function getForeignKeyJoinSuggestions(
  sources: QuerySourceObject[],
  dbinfo,
  options: JoinSuggestionOptions = {}
): JoinSuggestion[] {
  const { quote = x => x, upperCaseKeywords = true, defaultSchema } = options;
  const useAliases = options.useAliases || sources.some(x => x.alias);
  const onKeyword = upperCaseKeywords ? 'ON' : 'on';
  const andKeyword = upperCaseKeywords ? 'AND' : 'and';
  const usedNames = _.flatten(sources.map(x => [x.alias, x.name])).filter(Boolean);

  const res: JoinSuggestion[] = [];
  for (const source of sources) {
    if (source.objectTypeField != 'tables') continue;
    const sourceRef = source.alias || source.name;
    for (const link of getForeignKeyLinks(source.object, dbinfo)) {
      const alias = useAliases ? createUniqueAlias(link.target.pureName, usedNames) : null;
      const schemaPrefix =
        link.target.schemaName && defaultSchema && link.target.schemaName != defaultSchema
          ? `${link.target.schemaName}.`
          : '';
      const make = (q: (name: string) => string) => {
        const tableRef = alias || `${schemaPrefix}${q(link.target.pureName)}`;
        return `${schemaPrefix}${q(link.target.pureName)}${alias ? ` ${alias}` : ''} ${onKeyword} ${formatJoinCondition(
          tableRef,
          sourceRef,
          link.columns,
          q,
          andKeyword
        )}`;
      };
      res.push({ caption: make(x => x), value: make(quote) });
    }
  }
  return _.uniqBy(res, x => x.value);
}

/**
 * Suggestions for the condition after ON, eg. "o.customer_id = c.id" for "FROM customers c JOIN orders o ON |".
 * @param joined the table which was just joined (directly before ON)
 */
export function getForeignKeyOnConditionSuggestions(
  joined: QuerySourceObject,
  sources: QuerySourceObject[],
  dbinfo,
  options: JoinSuggestionOptions = {}
): JoinSuggestion[] {
  if (!joined || joined.objectTypeField != 'tables') return [];
  const { quote = x => x, upperCaseKeywords = true } = options;
  const andKeyword = upperCaseKeywords ? 'AND' : 'and';
  const joinedRef = joined.alias || joined.name;
  const others = sources.filter(x => !(equalsCi(x.name, joined.name) && (x.alias || '') == (joined.alias || '')));

  const res: JoinSuggestion[] = [];
  for (const link of getForeignKeyLinks(joined.object, dbinfo)) {
    for (const other of others.filter(x => sameObject(x.object, link.target))) {
      const otherRef = other.alias || other.name;
      // condition is written as "joined.column = other.column"
      const swapped = link.columns.map(x => ({ sourceColumn: x.targetColumn, targetColumn: x.sourceColumn }));
      res.push({
        caption: formatJoinCondition(joinedRef, otherRef, swapped, x => x, andKeyword),
        value: formatJoinCondition(joinedRef, otherRef, swapped, quote, andKeyword),
      });
    }
  }
  return _.uniqBy(res, x => x.value);
}

const NOT_ALIAS_WORDS = ['ON', 'WHERE', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'JOIN', 'USING', 'AS'];

/** For text ending with "JOIN table [alias] ON ", returns the joined table name and alias. */
export function parseJoinBeforeOn(textBeforeCursor: string): { name: string; alias?: string } | null {
  const match = (textBeforeCursor || '').match(
    /\bjoin\s+([^\s(),;]+)(?:\s+(?:as\s+)?([A-Za-z_][A-Za-z0-9_]*))?\s+on\s+$/i
  );
  if (!match) return null;
  const name = unquoteIdentifier(match[1].split('.').pop());
  const alias = match[2] && !NOT_ALIAS_WORDS.includes(match[2].toUpperCase()) ? match[2] : undefined;
  return { name, alias };
}

/** Query source joined directly before the trailing ON, eg. "orders o" in "... JOIN orders o ON ". */
export function findSourceJoinedBeforeOn(textBeforeCursor: string, sources: QuerySourceObject[]): QuerySourceObject {
  const joined = parseJoinBeforeOn(textBeforeCursor);
  if (!joined) return null;
  return (
    sources.find(x => equalsCi(x.name, joined.name) && equalsCi(x.alias, joined.alias)) ||
    sources.find(x => equalsCi(x.name, joined.name)) ||
    null
  );
}
