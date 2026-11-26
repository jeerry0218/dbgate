<script lang="ts">
  // Content of a database node in the DataGrip-like explorer tree: [schemas] -> object groups -> objects.
  // `data` is a database item ({ name, connection }) or a single-database connection.
  import _ from 'lodash';
  import { readable } from 'svelte/store';
  import { extractDbNameFromComposite, findDefaultSchema, findEngineDriver } from 'dbgate-tools';
  import FontIcon from '../icons/FontIcon.svelte';
  import { chevronExpandIcon } from '../icons/expandIcons';
  import { databaseObjectAppObjectSearchSettings, extensions } from '../stores';
  import * as databaseObjectAppObject from './DatabaseObjectAppObject.svelte';
  import { isMatchedByFilter } from './ExplorerObjectList.svelte';
  import { useDatabaseInfo, useDatabaseStatus, useSchemaList } from '../utility/metadataLoaders';
  import { _t } from '../translations';
  import { explorerDatabaseKey, explorerSchemaExpansion, isExplorerSchemaExpanded } from '../utility/explorerTree';
  import ExplorerObjectList from './ExplorerObjectList.svelte';
  import ExplorerSchemaContent from './ExplorerSchemaContent.svelte';

  export let data;
  export let filter = '';
  export let isMainMatched = false;
  export let isExpandedBySearch = false;
  export let isExpanded = false;
  export let passProps = {};

  $: connection = data?.connection ?? data;
  $: conid = connection?._id;
  $: database = data?.connection ? data.name : data?.defaultDatabase;
  $: databaseKey = explorerDatabaseKey(conid, database);
  $: driver = findEngineDriver(connection, $extensions);
  $: separateSchemas = !!connection?.useSeparateSchemas;
  $: objectFilter = isMainMatched ? '' : filter;

  // with separate schemas, every schema is loaded as its own database (db::schema)
  const noValue = readable(null);
  $: dbinfo = separateSchemas ? noValue : useDatabaseInfo({ conid, database });
  $: status = separateSchemas ? noValue : useDatabaseStatus({ conid, database });
  $: schemaList = useSchemaList({ conid, database: extractDbNameFromComposite(database) });
  $: defaultSchema = findDefaultSchema($schemaList, driver?.dialect);

  function countBySchema(info) {
    const res = {};
    for (const field of Object.keys(info || {})) {
      if (!Array.isArray(info[field])) continue;
      for (const obj of info[field]) {
        if (!obj?.schemaName || !obj?.pureName) continue;
        res[obj.schemaName] = (res[obj.schemaName] || 0) + 1;
      }
    }
    return res;
  }

  $: counts = separateSchemas ? {} : countBySchema($dbinfo);
  // system schemas are hidden like in DataGrip (they are only listed for connections with separate schemas)
  const SYSTEM_SCHEMAS = ['information_schema', 'pg_catalog', 'pg_toast', 'sys'];
  const isSystemSchema = name => SYSTEM_SCHEMAS.includes(name?.toLowerCase()) || /^pg_(toast_)?temp/i.test(name);

  $: schemas = separateSchemas
    ? _.sortBy(($schemaList || []).map(x => x.schemaName).filter(x => !isSystemSchema(x)))
    : _.sortBy(Object.keys(counts));
  $: showSchemas = separateSchemas || schemas.length > 1;

  // while searching, schemas without a matching object are hidden (not possible for separate schemas,
  // whose objects are loaded only when the schema is expanded)
  $: objectMatcher = objectFilter
    ? databaseObjectAppObject.createMatcher(objectFilter, $databaseObjectAppObjectSearchSettings)
    : null;
  $: matchedSchemas = objectMatcher && !separateSchemas ? getMatchedSchemas($dbinfo, objectMatcher) : null;
  $: shownSchemas = matchedSchemas ? schemas.filter(x => matchedSchemas.has(x)) : schemas;

  function getMatchedSchemas(info, matcher) {
    const res = new Set();
    for (const field of Object.keys(info || {})) {
      if (!Array.isArray(info[field])) continue;
      for (const obj of info[field]) {
        if (obj?.schemaName && obj?.pureName && isMatchedByFilter(matcher({ ...obj, objectTypeField: field }))) {
          res.add(obj.schemaName);
        }
      }
    }
    return res;
  }

  $: isLoading =
    !separateSchemas &&
    !$dbinfo &&
    (!$status || ['pending', 'checkStructure', 'loadStructure'].includes($status?.name));

  function toggleSchema(schemaName) {
    const key = `${databaseKey}::${schemaName}`;
    explorerSchemaExpansion.update(value => ({
      ...value,
      [key]: !isExplorerSchemaExpanded(value, databaseKey, schemaName, schemaName == defaultSchema),
    }));
  }
</script>

{#if $status?.name == 'error' && !separateSchemas}
  <div class="info error" title={$status?.message}>
    <FontIcon icon="img error" padRight />{$status?.message || _t('common.error', { defaultMessage: 'Error' })}
  </div>
{:else if isLoading}
  <div class="info">
    <FontIcon icon="icon loading" padRight />{_t('sqlObject.loadingStructure', {
      defaultMessage: 'Loading database structure',
    })}
  </div>
{:else if !showSchemas}
  <ExplorerObjectList
    {conid}
    {database}
    {connection}
    {driver}
    dbinfo={$dbinfo}
    {databaseKey}
    order={0}
    filter={objectFilter}
  />
{:else}
  {#each shownSchemas as schemaName (schemaName)}
    {@const index = schemas.indexOf(schemaName)}
    {@const expanded =
      isExplorerSchemaExpanded($explorerSchemaExpansion, databaseKey, schemaName, schemaName == defaultSchema) ||
      (!!objectFilter && isExpandedBySearch && !separateSchemas)}
    <div
      class="schema"
      on:click={() => toggleSchema(schemaName)}
      data-testid={`ExplorerDatabaseContent_schema_${schemaName}`}
    >
      <span class="expand-icon"><FontIcon icon={chevronExpandIcon(expanded)} /></span>
      <FontIcon icon="img schema" padRight />
      <span class:isDefault={schemaName == defaultSchema}>{schemaName}</span>
      {#if counts[schemaName]}<span class="count">{counts[schemaName]}</span>{/if}
    </div>
    {#if expanded}
      <div class="schema-content">
        {#if separateSchemas}
          <ExplorerSchemaContent
            {conid}
            database={`${extractDbNameFromComposite(database)}::${schemaName}`}
            {connection}
            {driver}
            {databaseKey}
            order={index}
            filter={objectFilter}
          />
        {:else}
          <ExplorerObjectList
            {conid}
            {database}
            {connection}
            {driver}
            dbinfo={$dbinfo}
            {schemaName}
            {databaseKey}
            order={index}
            filter={objectFilter}
          />
        {/if}
      </div>
    {/if}
  {/each}
{/if}

<style>
  .info {
    padding: 2px 5px;
    color: var(--theme-generic-font-grayed);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .info.error {
    color: var(--theme-generic-font-error);
  }
  .schema {
    padding: 2px 5px;
    cursor: pointer;
    white-space: nowrap;
    user-select: none;
    color: var(--theme-sidebar-foreground);
  }
  .schema:hover {
    background-color: var(--theme-sidebar-background-hover);
  }
  .expand-icon {
    margin-right: 3px;
  }
  .count {
    margin-left: 6px;
    color: var(--theme-generic-font-grayed);
  }
  .isDefault {
    font-weight: bold;
  }
  .schema-content {
    margin-left: 16px;
  }
</style>
