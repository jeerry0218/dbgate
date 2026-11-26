<script lang="ts">
  // Schema node content for connections with "separate schemas": the schema is loaded as database `db::schema`.
  import FontIcon from '../icons/FontIcon.svelte';
  import { useDatabaseInfo, useDatabaseStatus } from '../utility/metadataLoaders';
  import { _t } from '../translations';
  import ExplorerObjectList from './ExplorerObjectList.svelte';

  export let conid;
  export let database;
  export let connection;
  export let driver;
  export let databaseKey;
  export let order = 0;
  export let filter = '';

  $: dbinfo = useDatabaseInfo({ conid, database });
  $: status = useDatabaseStatus({ conid, database });
  $: isLoading = !$dbinfo && (!$status || ['pending', 'checkStructure', 'loadStructure'].includes($status?.name));
</script>

{#if $status?.name == 'error'}
  <div class="info error" title={$status?.message}>
    <FontIcon icon="img error" padRight />{$status?.message || _t('common.error', { defaultMessage: 'Error' })}
  </div>
{:else if isLoading}
  <div class="info">
    <FontIcon icon="icon loading" padRight />{_t('sqlObject.loadingStructure', {
      defaultMessage: 'Loading database structure',
    })}
  </div>
{:else}
  <ExplorerObjectList {conid} {database} {connection} {driver} dbinfo={$dbinfo} {databaseKey} {order} {filter} />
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
</style>
