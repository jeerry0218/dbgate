<script lang="ts">
  import { filterName, findEngineDriver, getConnectionLabel } from 'dbgate-tools';
  import _ from 'lodash';
  import { useDatabaseList, useSettings } from '../utility/metadataLoaders';
  import AppObjectList from './AppObjectList.svelte';
  import * as databaseAppObject from './DatabaseAppObject.svelte';
  import { volatileConnectionMapStore } from '../utility/api';
  import { getLocalStorage } from '../utility/storageCache';
  import { extensions } from '../stores';
  import { chevronExpandIcon } from '../icons/expandIcons';
  import ExplorerDatabaseContent from './ExplorerDatabaseContent.svelte';
  import {
    expandedExplorerDatabases,
    explorerDatabaseKey,
    isExplorerTreeMode,
    setExplorerDatabaseExpanded,
    supportsExplorerObjectTree,
  } from '../utility/explorerTree';

  export let filter;
  export let data;
  export let passProps;

  export let isExpandedBySearch;
  export let isExpanded;
  export let isMainMatched;

  $: isExpandedOnlyBySearch = isExpandedBySearch && !isExpanded;

  $: databases = useDatabaseList({ conid: isExpandedOnlyBySearch ? null : data._id });
  $: dbList = isExpandedOnlyBySearch ? getLocalStorage(`database_list_${data._id}`) || [] : $databases || [];

  // DataGrip-like explorer: database nodes expand into schemas and objects
  const settings = useSettings();
  $: treeMode = isExplorerTreeMode($settings) && supportsExplorerObjectTree(findEngineDriver(data, $extensions));

  // .filter(x => filterName(filter, x.name, data.displayName, data.server))
</script>

<AppObjectList
  list={_.sortBy(dbList, x => x.sortOrder ?? x.name).map(db => ({ ...db, connection: data }))}
  module={databaseAppObject}
  {passProps}
  filter={isMainMatched ? '' : filter}
  {isExpandedBySearch}
  subItemsComponent={treeMode ? () => ExplorerDatabaseContent : undefined}
  isExpandable={() => treeMode}
  expandOnClick={treeMode ? 'expandOnly' : false}
  expandIconFunc={chevronExpandIcon}
  getIsExpanded={db => $expandedExplorerDatabases.includes(explorerDatabaseKey(data._id, db.name))}
  setIsExpanded={(db, value) => setExplorerDatabaseExpanded(data._id, db.name, value)}
/>
