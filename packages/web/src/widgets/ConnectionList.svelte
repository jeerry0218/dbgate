<script lang="ts">
  import _ from 'lodash';
  import InlineButton from '../buttons/InlineButton.svelte';
  import SearchInput from '../elements/SearchInput.svelte';
  import WidgetsInnerContainer from './WidgetsInnerContainer.svelte';
  import { useConfig, useConnectionList, useServerStatus } from '../utility/metadataLoaders';
  import SearchBoxWrapper from '../elements/SearchBoxWrapper.svelte';
  import AppObjectList from '../appobj/AppObjectList.svelte';
  import * as connectionAppObject from '../appobj/ConnectionAppObject.svelte';
  import SubDatabaseList from '../appobj/SubDatabaseList.svelte';
  import {
    commandsCustomized,
    expandedConnections,
    openedConnections,
    openedSingleDatabaseConnections,
    openedTabs,
    emptyConnectionGroupNames,
    collapsedConnectionGroupNames,
    focusedConnectionOrDatabase,
    getFocusedConnectionOrDatabase,
    currentDatabase,
    getCurrentConfig,
    connectionAppObjectSearchSettings,
    getConnectionAppObjectSearchSettings,
  } from '../stores';
  import runCommand from '../commands/runCommand';
  import { filterName, getConnectionLabel } from 'dbgate-tools';
  import { useConnectionColorFactory } from '../utility/useConnectionColor';
  import FontIcon from '../icons/FontIcon.svelte';
  import CloseSearchButton from '../buttons/CloseSearchButton.svelte';
  import { apiCall, volatileConnectionMapStore } from '../utility/api';
  import LargeButton from '../buttons/LargeButton.svelte';
  import { plusExpandIcon, chevronExpandIcon } from '../icons/expandIcons';
  import { safeJsonParse } from 'dbgate-tools';
  import { showModal } from '../modals/modalTools';
  import InputTextModal from '../modals/InputTextModal.svelte';
  import ConfirmModal from '../modals/ConfirmModal.svelte';
  import AppObjectListHandler from './AppObjectListHandler.svelte';
  import { getLocalStorage } from '../utility/storageCache';
  import { switchCurrentDatabase } from '../utility/common';
  import openNewTab from '../utility/openNewTab';
  import { openConnection } from '../appobj/ConnectionAppObject.svelte';
  import ExplorerDatabaseContent from '../appobj/ExplorerDatabaseContent.svelte';
  import * as databaseObjectAppObject from '../appobj/DatabaseObjectAppObject.svelte';
  import { matchDatabaseObjectAppObject } from '../appobj/appObjectTools';
  import { useSettings } from '../utility/metadataLoaders';
  import {
    expandedExplorerDatabases,
    expandedExplorerObjects,
    explorerDatabaseKey,
    explorerObjectKey,
    getExplorerLoadedObjectNames,
    getExplorerVisibleObjects,
    isExplorerTreeMode,
    setExplorerDatabaseExpanded,
    supportsExplorerObjectTree,
  } from '../utility/explorerTree';
  import { extensions, getActiveTab, selectedDatabaseObjectAppObject } from '../stores';
  import { extractDbNameFromComposite, findEngineDriver } from 'dbgate-tools';
  import { onDestroy } from 'svelte';
  import { registerExplorerFocusTarget } from '../utility/explorerFocus';
  import {
    getBoolSettingsValue,
    getConnectionClickActionSetting,
    getDatabaseClickActionSetting,
    getOpenDetailOnArrowsSettings,
  } from '../settings/settingsTools';
  import DropDownButton from '../buttons/DropDownButton.svelte';
  import { _t } from '../translations';

  const connections = useConnectionList();
  const serverStatus = useServerStatus();

  export let passProps: any = {};

  let filter = '';
  let domListHandler;

  // DataGrip-like explorer tree: databases and single-database connections expand into their objects
  const settings = useSettings();
  $: treeMode = isExplorerTreeMode($settings);

  function isConnectionExpandable(data, treeMode, openedConnections, openedSingleDatabaseConnections, extensions) {
    if (!data.singleDatabase) return openedConnections.includes(data._id);
    return (
      treeMode &&
      openedSingleDatabaseConnections.includes(data._id) &&
      supportsExplorerObjectTree(findEngineDriver(data, extensions))
    );
  }

  function setConnectionExpanded(data, value) {
    if (data.singleDatabase) {
      setExplorerDatabaseExpanded(data._id, data.defaultDatabase, value);
    } else {
      expandedConnections.update(old => (value ? _.uniq([...old, data._id]) : old.filter(x => x != data._id)));
    }
  }

  // tree position: connections and databases are kept in focusedConnectionOrDatabase,
  // objects (tables...) also in selectedDatabaseObjectAppObject (used by commands working with the selected object)
  const treeSelectionStore = {
    subscribe: focusedConnectionOrDatabase.subscribe,
    set: value => {
      focusedConnectionOrDatabase.set(value);
      if (value?.pureName) {
        selectedDatabaseObjectAppObject.set(
          _.pick(value, ['conid', 'database', 'objectTypeField', 'pureName', 'schemaName'])
        );
      }
    },
    update: fn => treeSelectionStore.set(fn(getFocusedConnectionOrDatabase())),
  };

  function matchTreeNode(o1, o2) {
    return (
      o1?.conid == o2?.conid &&
      o1?.database == o2?.database &&
      (o1?.pureName ?? null) == (o2?.pureName ?? null) &&
      (o1?.schemaName ?? null) == (o2?.schemaName ?? null) &&
      (o1?.objectTypeField ?? null) == (o2?.objectTypeField ?? null)
    );
  }

  function getParentNode(item) {
    const con = item.connection;
    if (item.pureName) {
      // object -> database node (or the single-database connection node)
      return con?.singleDatabase
        ? { connection: con, conid: con._id, database: con.defaultDatabase }
        : { connection: con, conid: item.conid, database: extractDbNameFromComposite(item.database) };
    }
    if (item.database && !con?.singleDatabase) {
      return { connection: con, conid: item.conid, database: null };
    }
    return null;
  }

  // ArrowRight / ArrowLeft (DataGrip: expand, collapse or go to the parent node)
  function handleTreeExpansion(item, value) {
    const con = item.connection;
    const goToParent = () => {
      const parent = getParentNode(item);
      if (parent) treeSelectionStore.set(parent);
    };

    if (item.pureName) {
      const key = explorerObjectKey(item);
      const expandable = ['tables', 'views', 'matviews'].includes(item.objectTypeField);
      if (value) {
        if (expandable) expandedExplorerObjects.update(list => _.uniq([...list, key]));
      } else if ($expandedExplorerObjects.includes(key)) {
        expandedExplorerObjects.update(list => list.filter(x => x != key));
      } else {
        goToParent();
      }
      return;
    }

    if (item.database && !con?.singleDatabase) {
      const expanded = $expandedExplorerDatabases.includes(explorerDatabaseKey(item.conid, item.database));
      if (value) setExplorerDatabaseExpanded(item.conid, item.database, true);
      else if (expanded) setExplorerDatabaseExpanded(item.conid, item.database, false);
      else goToParent();
      return;
    }

    // connection node
    if (value) {
      const opened = con?.singleDatabase
        ? $openedSingleDatabaseConnections.includes(con._id)
        : $openedConnections.includes(con._id);
      if (!opened) openConnection(con);
      setConnectionExpanded(con, true);
    } else {
      setConnectionExpanded(con, false);
    }
  }

  // Cmd+1 in the table list switches to this tree (see explorerFocus.ts)
  const unregisterFocusTarget = registerExplorerFocusTarget({
    pane: 'connections',
    isVisible: () => !!domListHandler?.isVisible(),
    containsFocus: () => !!domListHandler?.containsFocus(),
    focus: () => {
      // DataGrip-like explorer tree: land on the object of the active tab, when it is visible in the tree
      const props = getActiveTab()?.props;
      if (treeMode && props?.pureName) {
        const item = getFocusFlatList().find(x => x.pureName && matchDatabaseObjectAppObject(x, props));
        if (item) treeSelectionStore.set(item);
      }
      domListHandler?.focusList();
    },
  });
  onDestroy(unregisterFocusTarget);
  let domContainer = null;
  let domFilter = null;

  const RECENT_AND_UNSAVED_LABEL = _t('connection.recentUnsaved', { defaultMessage: 'Recent & unsaved' });

  function extractConnectionParent(data, openedConnections, openedSingleDatabaseConnections) {
    if (data.parent) {
      return data.parent;
    }
    if (data.unsaved && !openedConnections.includes(data._id) && !openedSingleDatabaseConnections.includes(data._id)) {
      return RECENT_AND_UNSAVED_LABEL;
    }

    return null;
  }

  $: connectionsWithStatus =
    $connections && $serverStatus
      ? $connections.map(conn => ({
          ...conn,
          status: $serverStatus[$volatileConnectionMapStore[conn._id] || conn._id],
        }))
      : $connections;

  $: connectionsWithParent = _.sortBy(
    connectionsWithStatus
      ? connectionsWithStatus?.filter(x =>
          extractConnectionParent(x, $openedConnections, $openedSingleDatabaseConnections)
        )
      : [],
    connection => (getConnectionLabel(connection) || '').toUpperCase()
  );
  $: connectionsWithoutParent = _.sortBy(
    connectionsWithStatus
      ? connectionsWithStatus?.filter(
          x => !extractConnectionParent(x, $openedConnections, $openedSingleDatabaseConnections)
        )
      : [],
    connection => (getConnectionLabel(connection) || '').toUpperCase()
  );

  function getFocusFlatList() {
    const expanded = $expandedConnections;
    const opened = $openedConnections;
    const status = $serverStatus;
    const collapsedGroups = $collapsedConnectionGroupNames;

    // same order as rendered: folders sorted by name (AppObjectList sortGroups), collapsed folders skipped,
    // then connections without a folder
    const byParent = _.groupBy(connectionsWithParent, x =>
      extractConnectionParent(x, $openedConnections, $openedSingleDatabaseConnections)
    );
    const visibleWithParent = _.flatten(
      _.sortBy(_.keys(byParent))
        .filter(group => !collapsedGroups.includes(group))
        .map(group => byParent[group])
    );

    const res = [];
    for (const con of [...visibleWithParent, ...connectionsWithoutParent]) {
      const databases = getLocalStorage(`database_list_${con._id}`) || [];
      // explorer tree: objects of loaded databases are searched too
      const objectNames = treeMode ? getExplorerLoadedObjectNames(con._id) : [];
      if (!filterName(filter, con.displayName, con.server, ...databases.map(x => x.name), ...objectNames)) {
        continue;
      }

      res.push({
        connection: con,
        conid: con._id,
        database: con.singleDatabase ? con.defaultDatabase : null,
      });

      if (con.singleDatabase) {
        // explorer tree: objects of an expanded single-database connection (only rendered nodes are published)
        if (treeMode) res.push(...getExplorerVisibleObjects(con._id, con.defaultDatabase));
        continue;
      }

      if ((expanded.includes(con._id) && opened.includes(con._id) && status?.[con._id]?.name == 'ok') || filter) {
        for (const db of _.sortBy(databases, x => x.sortOrder ?? x.name)) {
          const dbObjectNames = treeMode ? getExplorerLoadedObjectNames(con._id, db.name) : [];
          if (!filterName(filter, con.displayName, con.server, db.name, ...dbObjectNames)) {
            continue;
          }

          res.push({
            conid: con._id,
            database: db.name,
            connection: con,
          });

          if (treeMode) res.push(...getExplorerVisibleObjects(con._id, db.name));
        }
      }
    }

    return res;
  }

  const handleRefreshConnections = () => {
    for (const conid of $openedConnections) {
      apiCall('server-connections/refresh', { conid });
    }
  };

  const handleDropOnGroup = (data, group) => {
    if (group == RECENT_AND_UNSAVED_LABEL) {
      return;
    }
    const json = safeJsonParse(data);
    if (json?._id) {
      // if (json.parent) {
      //   emptyConnectionGroupNames.update(x => x.filter(y => y != json.parent));
      // }
      apiCall('connections/update', {
        _id: json?._id,
        values: { parent: group, unsaved: false },
      });
    }
  };

  const connectionColorFactory = useConnectionColorFactory();

  function createGroupContextMenu(folder) {
    const handleRename = () => {
      showModal(InputTextModal, {
        value: folder,
        label: _t('connection.newFolderName', { defaultMessage: 'New folder name' }),
        header: _t('connection.renameFolder', { defaultMessage: 'Rename folder' }),
        onConfirm: async newFolder => {
          emptyConnectionGroupNames.update(folders => _.uniq(folders.map(fld => (fld == folder ? newFolder : fld))));
          apiCall('connections/batch-change-folder', {
            folder,
            newFolder,
          });
        },
      });
    };

    const handleDelete = () => {
      showModal(ConfirmModal, {
        message: _t('connection.deleteFolderConfirm', {
          defaultMessage: 'Really delete folder {folder}? Connections in folder will be moved into root folder.',
          values: { folder },
        }),
        onConfirm: () => {
          emptyConnectionGroupNames.update(folders => folders.filter(fld => fld != folder));
          apiCall('connections/batch-change-folder', {
            folder,
            newFolder: '',
          });
        },
      });
    };

    return [
      { text: _t('common.rename', { defaultMessage: 'Rename' }), onClick: handleRename },
      { text: _t('common.delete', { defaultMessage: 'Delete' }), onClick: handleDelete },
    ];
  }

  function createSearchMenu() {
    const res = [];
    res.push({ label: _t('common.searchBy', { defaultMessage: 'Search by:' }), isBold: true, disabled: true });
    res.push({ label: _t('connection.displayName', { defaultMessage: 'Display name' }), switchValue: 'displayName' });
    res.push({ label: _t('connection.server', { defaultMessage: 'Server' }), switchValue: 'server' });
    res.push({ label: _t('connection.user', { defaultMessage: 'User' }), switchValue: 'user' });
    res.push({ label: _t('connection.engine', { defaultMessage: 'Database engine' }), switchValue: 'engine' });
    res.push({ label: _t('connection.database', { defaultMessage: 'Database name' }), switchValue: 'database' });
    return res.map(item => ({
      ...item,
      switchStore: connectionAppObjectSearchSettings,
      switchStoreGetter: getConnectionAppObjectSearchSettings,
    }));
  }
</script>

<SearchBoxWrapper {filter}>
  <SearchInput
    placeholder={_t('connection.search.placeholder', { defaultMessage: 'Search connection or database' })}
    bind:value={filter}
    bind:this={domFilter}
    onFocusFilteredList={() => {
      domListHandler?.focusFirst();
    }}
    data-testid="ConnectionList_search"
  />
  <CloseSearchButton bind:filter />
  <DropDownButton
    icon={filter ? 'img filter-active' : 'icon filter'}
    menu={createSearchMenu}
    square={!!filter}
    narrow={false}
  />
  {#if $commandsCustomized['new.connection']?.enabled}
    <InlineButton
      on:click={() => runCommand('new.connection')}
      title={_t('connection.new.title', { defaultMessage: 'Add new connection' })}
      data-testid="ConnectionList_buttonNewConnection"
    >
      <FontIcon icon="icon plus-thick" />
    </InlineButton>
    <InlineButton
      on:click={() => runCommand('new.connection.folder')}
      title={_t('connection.new.folder.title', { defaultMessage: 'Add new connection folder' })}
    >
      <FontIcon icon="icon add-folder" />
    </InlineButton>
  {/if}
  <InlineButton
    on:click={handleRefreshConnections}
    title={_t('connection.refresh.title', { defaultMessage: 'Refresh connection list' })}
  >
    <FontIcon icon="icon refresh" />
  </InlineButton>
</SearchBoxWrapper>
<WidgetsInnerContainer
  bind:this={domContainer}
  on:drop={e => {
    var data = e.dataTransfer.getData('app_object_drag_data');
    if (data) {
      handleDropOnGroup(data, '');
    }
  }}
  data-testid="ConnectionList_container"
>
  <AppObjectListHandler
    bind:this={domListHandler}
    list={getFocusFlatList}
    selectedObjectStore={treeSelectionStore}
    getSelectedObject={getFocusedConnectionOrDatabase}
    selectedObjectMatcher={matchTreeNode}
    expandWithArrows={treeMode}
    getDefaultFocusedItem={() =>
      $currentDatabase
        ? {
            conid: $currentDatabase?.connection?._id,
            database: $currentDatabase?.name,
            connection: $currentDatabase?.connection,
          }
        : null}
    onScrollTop={() => {
      domContainer?.scrollTop();
    }}
    onFocusFilterBox={text => {
      domFilter?.focus(text);
    }}
    handleObjectClick={(data, clickAction) => {
      const connectionClickAction = getConnectionClickActionSetting();
      const databaseClickAction = getDatabaseClickActionSetting();
      const openDetailOnArrows = getOpenDetailOnArrowsSettings();

      if (data.pureName) {
        // explorer tree: table, view... (preview on arrows, open + focus on Enter)
        databaseObjectAppObject.handleObjectClick(data, clickAction);
        return;
      }

      if (data.database) {
        if (databaseClickAction == 'switch' && clickAction == 'leftClick') {
          switchCurrentDatabase({ connection: data.connection, name: data.database });
        }

        if (clickAction == 'keyEnter' || clickAction == 'dblClick') {
          switchCurrentDatabase({ connection: data.connection, name: data.database });
        }
      } else {
        if (clickAction == 'keyEnter' || clickAction == 'dblClick') {
          openConnection(data.connection);
        } else {
          const config = getCurrentConfig();
          if (
            config.runAsPortal == false &&
            !config.storageDatabase &&
            connectionClickAction == 'openDetails' &&
            (clickAction == 'leftClick' || (clickAction == 'keyArrow' && openDetailOnArrows))
          ) {
            openNewTab({
              title: getConnectionLabel(data.connection),
              icon: 'img connection',
              tabComponent: 'ConnectionTab',
              tabPreviewMode: true,
              props: {
                conid: data.conid,
              },
            });
          }
        }
      }
    }}
    handleExpansion={(item, value) => {
      if (treeMode) {
        handleTreeExpansion(item, value);
        return;
      }
      if (item.database) {
        return;
      }
      expandedConnections.update(old => (value ? [...old, item.conid] : old.filter(x => x != item.conid)));
    }}
  >
    <AppObjectList
      list={connectionsWithParent}
      module={connectionAppObject}
      subItemsComponent={data => (data.singleDatabase ? ExplorerDatabaseContent : SubDatabaseList)}
      expandOnClick={data => (treeMode && data.singleDatabase ? 'expandOnly' : true)}
      isExpandable={data =>
        isConnectionExpandable(data, treeMode, $openedConnections, $openedSingleDatabaseConnections, $extensions)}
      {filter}
      passProps={{
        ...passProps,
        connectionColorFactory: $connectionColorFactory,
        showPinnedInsteadOfUnpin: true,
        searchSettings: $connectionAppObjectSearchSettings,
      }}
      getIsExpanded={data =>
        data.singleDatabase
          ? treeMode && $expandedExplorerDatabases.includes(explorerDatabaseKey(data._id, data.defaultDatabase))
          : $expandedConnections.includes(data._id)}
      setIsExpanded={(data, value) => setConnectionExpanded(data, value)}
      groupIconFunc={chevronExpandIcon}
      groupFunc={data => extractConnectionParent(data, $openedConnections, $openedSingleDatabaseConnections)}
      expandIconFunc={treeMode ? chevronExpandIcon : plusExpandIcon}
      onDropOnGroup={handleDropOnGroup}
      emptyGroupNames={$emptyConnectionGroupNames}
      sortGroups
      groupContextMenu={createGroupContextMenu}
      collapsedGroupNames={collapsedConnectionGroupNames}
    />
    {#if (connectionsWithParent?.length > 0 && connectionsWithoutParent?.length > 0) || ($emptyConnectionGroupNames.length > 0 && connectionsWithoutParent?.length > 0)}
      <div class="br" />
    {/if}
    <AppObjectList
      list={connectionsWithoutParent}
      module={connectionAppObject}
      subItemsComponent={data => (data.singleDatabase ? ExplorerDatabaseContent : SubDatabaseList)}
      expandOnClick={data => (treeMode && data.singleDatabase ? 'expandOnly' : true)}
      expandIconFunc={treeMode ? chevronExpandIcon : plusExpandIcon}
      isExpandable={data =>
        isConnectionExpandable(data, treeMode, $openedConnections, $openedSingleDatabaseConnections, $extensions)}
      {filter}
      passProps={{
        ...passProps,
        connectionColorFactory: $connectionColorFactory,
        showPinnedInsteadOfUnpin: true,
        searchSettings: $connectionAppObjectSearchSettings,
      }}
      getIsExpanded={data =>
        data.singleDatabase
          ? treeMode && $expandedExplorerDatabases.includes(explorerDatabaseKey(data._id, data.defaultDatabase))
          : $expandedConnections.includes(data._id)}
      setIsExpanded={(data, value) => setConnectionExpanded(data, value)}
    />
  </AppObjectListHandler>
  {#if $connections && $connections.length == 0 && $openedConnections.length == 0 && $commandsCustomized['new.connection']?.enabled && !$openedTabs.find(x => !x.closedTime && x.tabComponent == 'ConnectionTab' && !x.props?.conid)}
    <LargeButton icon="icon new-connection" on:click={() => runCommand('new.connection')} fillHorizontal
      >Add new connection</LargeButton
    >
    <!-- <ToolbarButton icon="icon new-connection" on:click={() => runCommand('new.connection')}>
      Add new connection
    </ToolbarButton> -->
  {/if}
</WidgetsInnerContainer>

<style>
  .br {
    background: var(--theme-searchbox-background);
    height: 1px;
    margin: 5px 10px;
  }
</style>
