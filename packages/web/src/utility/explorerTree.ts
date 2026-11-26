// DataGrip-like database explorer: connections, databases, schemas, objects and columns in one tree.
// Enabled by the "explorer.treeMode" setting (default on). In this mode the separate
// "Tables, views, functions" panel is hidden and database objects are shown under the database node.

import _ from 'lodash';
import { get, writable, type Writable } from 'svelte/store';
import { extractDbNameFromComposite, extractSchemaNameFromComposite, isCompositeDbName } from 'dbgate-tools';
import { currentDatabase, writableWithStorage } from '../stores';
import { getBoolSettingsValue } from '../settings/settingsTools';

export const EXPLORER_TREE_MODE_SETTING = 'explorer.treeMode';
export const HIDE_ICON_BAR_SETTING = 'layout.hideIconBar';

/** The vertical icon bar on the left is replaced by a slim header of the left panel (default on). */
export function isIconBarHidden(settings?: any) {
  if (settings) return settings[HIDE_ICON_BAR_SETTING] ?? true;
  return getBoolSettingsValue(HIDE_ICON_BAR_SETTING, true);
}

export function isExplorerTreeMode(settings?: any) {
  if (settings) return settings[EXPLORER_TREE_MODE_SETTING] ?? true;
  return getBoolSettingsValue(EXPLORER_TREE_MODE_SETTING, true);
}

/** Engines whose database content is shown in the tree (SQL tables, document collections). */
export function supportsExplorerObjectTree(driver) {
  const types = driver?.databaseEngineTypes || [];
  return types.includes('sql') || types.includes('document');
}

export function explorerDatabaseKey(conid: string, database: string) {
  return `${conid}::${extractDbNameFromComposite(database)}`;
}

// expanded database nodes (keys from explorerDatabaseKey)
export const expandedExplorerDatabases = writableWithStorage<string[]>([], 'explorerExpandedDatabases');
// schema nodes: key `${databaseKey}::${schemaName}` -> expanded
export const explorerSchemaExpansion = writableWithStorage<{ [key: string]: boolean }>({}, 'explorerSchemaExpansion');
// collapsed object type groups (Tables, Views...) per database/schema node
export const explorerCollapsedGroups = writableWithStorage<{ [key: string]: string[] }>({}, 'explorerCollapsedGroups');
// tables/views expanded to show columns (not persisted)
export const expandedExplorerObjects = writable<string[]>([]);

export function explorerObjectKey(data) {
  return `${data.conid}::${data.database}::${data.objectTypeField}::${data.schemaName ?? ''}::${data.pureName}`;
}

export function setExplorerDatabaseExpanded(conid: string, database: string, value: boolean) {
  const key = explorerDatabaseKey(conid, database);
  expandedExplorerDatabases.update(list => (value ? _.uniq([...list, key]) : list.filter(x => x != key)));
}

export function isExplorerSchemaExpanded(expansion, databaseKey: string, schemaName: string, isDefault: boolean) {
  const value = expansion[`${databaseKey}::${schemaName}`];
  return value ?? isDefault;
}

/** Store adapter for AppObjectList's collapsedGroupNames, separate for every database/schema node. */
export function createExplorerCollapsedGroupsStore(nodeKey: string): Writable<string[]> {
  return {
    subscribe: run => explorerCollapsedGroups.subscribe(value => run(value[nodeKey] || [])),
    set: value => explorerCollapsedGroups.update(all => ({ ...all, [nodeKey]: value })),
    update: fn => explorerCollapsedGroups.update(all => ({ ...all, [nodeKey]: fn(all[nodeKey] || []) })),
  };
}

// Visible object nodes of every expanded database (in display order), published by the rendered subtrees.
// Used for keyboard navigation (the connection list builds one flat list from it).
// key: `${databaseKey}|${order}`
export const explorerVisibleObjects = writable<{ [key: string]: { order: number; items: any[] } }>({});
// object names of loaded databases (kept after collapsing), used by the search filter of connection
// and database nodes; key: `${databaseKey}|${order}`
export const explorerLoadedObjectNames = writable<{ [key: string]: string[] }>({});

export function getExplorerVisibleObjects(conid: string, database: string) {
  const prefix = `${explorerDatabaseKey(conid, database)}|`;
  const all = get(explorerVisibleObjects);
  return _.flatten(
    _.sortBy(
      Object.keys(all)
        .filter(key => key.startsWith(prefix))
        .map(key => all[key]),
      x => x.order
    ).map(x => x.items)
  );
}

export function getExplorerLoadedObjectNames(conid: string, database?: string) {
  const all = get(explorerLoadedObjectNames);
  const prefix = database ? `${explorerDatabaseKey(conid, database)}|` : `${conid}::`;
  return _.flatten(
    Object.keys(all)
      .filter(key => key.startsWith(prefix))
      .map(key => all[key])
  );
}

// Switching to a database expands its node, like the old "Tables" panel showed its content at once.
let lastCurrentDatabaseKey = null;
currentDatabase.subscribe(db => {
  const conid = db?.connection?._id;
  const key = conid && db?.name ? `${conid}::${db.name}` : null;
  if (key == lastCurrentDatabaseKey) return;
  lastCurrentDatabaseKey = key;
  if (!key || !isExplorerTreeMode()) return;
  setExplorerDatabaseExpanded(conid, db.name, true);
  if (isCompositeDbName(db.name)) {
    const schemaName = extractSchemaNameFromComposite(db.name);
    const schemaKey = `${explorerDatabaseKey(conid, db.name)}::${schemaName}`;
    explorerSchemaExpansion.update(value => ({ ...value, [schemaKey]: true }));
  }
});
