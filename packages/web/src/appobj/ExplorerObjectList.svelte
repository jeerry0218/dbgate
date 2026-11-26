<script lang="ts" context="module">
  const OBJECT_TYPE_FIELDS = [
    'tables',
    'collections',
    'views',
    'matviews',
    'procedures',
    'functions',
    'triggers',
    'schedulerEvents',
  ];

  export function isMatchedByFilter(matchResult) {
    return matchResult !== false && matchResult !== 'none';
  }
</script>

<script lang="ts">
  // Database objects (grouped by type) of one database or schema node of the DataGrip-like explorer tree.
  import _ from 'lodash';
  import { onDestroy } from 'svelte';
  import AppObjectList from './AppObjectList.svelte';
  import * as databaseObjectAppObject from './DatabaseObjectAppObject.svelte';
  import SubTableColumnList from './SubTableColumnList.svelte';
  import SubProcedureParamList from './SubProcedureParamList.svelte';
  import SubProcedureLineList from './SubProcedureLineList.svelte';
  import { chevronExpandIcon } from '../icons/expandIcons';
  import { databaseObjectAppObjectSearchSettings } from '../stores';
  import { getObjectTypeFieldLabel } from '../utility/common';
  import { _t } from '../translations';
  import {
    createExplorerCollapsedGroupsStore,
    expandedExplorerObjects,
    explorerLoadedObjectNames,
    explorerObjectKey,
    explorerVisibleObjects,
  } from '../utility/explorerTree';

  export let conid;
  // database name used by the objects (composite db::schema for connections with separate schemas)
  export let database;
  export let connection;
  export let driver;
  // raw objects of DatabaseInfo, eg. { tables: [...], views: [...] }
  export let dbinfo;
  export let schemaName = undefined;
  // key of the database node (explorerDatabaseKey) and order of this list inside it
  export let databaseKey;
  export let order = 0;
  export let filter = '';

  $: nodeKey = `${databaseKey}|${order}`;
  $: collapsedGroupNames = createExplorerCollapsedGroupsStore(nodeKey);

  $: sortArgs =
    $databaseObjectAppObjectSearchSettings.sortBy == 'rowCount'
      ? [
          ['rowCount', 'sizeBytes', 'pureName'],
          ['desc', 'desc', 'asc'],
        ]
      : $databaseObjectAppObjectSearchSettings.sortBy == 'sizeBytes'
        ? [
            ['sizeBytes', 'rowCount', 'pureName'],
            ['desc', 'desc', 'asc'],
          ]
        : [['pureName'], ['asc']];

  $: objectList = _.flatten(
    OBJECT_TYPE_FIELDS.map(objectTypeField =>
      _.orderBy(
        ((dbinfo || {})[objectTypeField] || [])
          .filter(obj => schemaName === undefined || obj.schemaName == schemaName)
          .map(obj => ({ ...obj, objectTypeField, conid, database })),
        sortArgs[0],
        // @ts-ignore
        sortArgs[1]
      )
    )
  );

  function getAppObjectGroup(data) {
    if (data.objectTypeField == 'tables' && data.pureName.match(databaseObjectAppObject.TABLE_BACKUP_REGEX)) {
      return _t('dbObject.tableBackups', { defaultMessage: 'Table Backups' });
    }
    return getObjectTypeFieldLabel(data.objectTypeField, driver);
  }

  // publish visible objects (same order as rendered) for keyboard navigation and object names for search
  $: matcher = databaseObjectAppObject.createMatcher(filter, $databaseObjectAppObjectSearchSettings);
  // while searching, only matching objects are rendered (so groups without a match disappear)
  $: renderedList = filter ? objectList.filter((x: any) => isMatchedByFilter(matcher(x))) : objectList;
  $: publishVisibleObjects(objectList, $collapsedGroupNames, matcher, nodeKey);

  function publishVisibleObjects(list, collapsedGroups, matcher, key) {
    const grouped = _.groupBy(list, getAppObjectGroup);
    const visible = _.flatten(
      Object.keys(grouped)
        .filter(group => !collapsedGroups.includes(group))
        .map(group => grouped[group].filter(x => !filter || isMatchedByFilter(matcher(x))))
    ).map(x => ({ ...x, connection }));
    explorerVisibleObjects.update(all => ({ ...all, [key]: { order, items: visible } }));
    explorerLoadedObjectNames.update(all => ({ ...all, [key]: list.map(x => x.pureName) }));
  }

  onDestroy(() => {
    explorerVisibleObjects.update(all => _.omit(all, [nodeKey]));
  });
</script>

<AppObjectList
  list={renderedList}
  initialRenderCount={200}
  renderBatchSize={200}
  module={databaseObjectAppObject}
  groupFunc={getAppObjectGroup}
  groupIconFunc={chevronExpandIcon}
  {collapsedGroupNames}
  subItemsComponent={(data, { isExpandedBySearch }) =>
    data.objectTypeField == 'procedures' || data.objectTypeField == 'functions'
      ? isExpandedBySearch
        ? SubProcedureLineList
        : SubProcedureParamList
      : isExpandedBySearch && (data.objectTypeField == 'views' || data.objectTypeField == 'matviews')
        ? SubProcedureLineList
        : SubTableColumnList}
  isExpandable={data =>
    data.objectTypeField == 'tables' ||
    data.objectTypeField == 'views' ||
    data.objectTypeField == 'matviews' ||
    ((data.objectTypeField == 'procedures' || data.objectTypeField == 'functions') && !!data.parameters?.length)}
  expandIconFunc={chevronExpandIcon}
  {filter}
  passProps={{
    showPinnedInsteadOfUnpin: true,
    connection,
    hideSchemaName: true,
    searchSettings: $databaseObjectAppObjectSearchSettings,
    explorerTree: true,
  }}
  getIsExpanded={data => $expandedExplorerObjects.includes(explorerObjectKey(data))}
  setIsExpanded={(data, value) => {
    const key = explorerObjectKey(data);
    expandedExplorerObjects.update(list => (value ? _.uniq([...list, key]) : list.filter(x => x != key)));
  }}
/>
