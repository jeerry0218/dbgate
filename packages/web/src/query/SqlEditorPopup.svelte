<script lang="ts" context="module">
  export interface SqlEditorPopupAction {
    text: string;
    onClick: () => void;
  }
</script>

<script lang="ts">
  import _ from 'lodash';
  import { createEventDispatcher, onMount } from 'svelte';
  import FontIcon from '../icons/FontIcon.svelte';
  import { databaseObjectIcons } from '../appobj/DatabaseObjectAppObject.svelte';
  import { _t } from '../translations';
  import type { ResolvedSqlObject } from './sqlEditorAssist';

  // page coordinates of the popup (below the anchor line) and of the anchor line top (for flipping above)
  export let left: number;
  export let top: number;
  export let anchorTop: number;

  export let documentation: ResolvedSqlObject = null;
  export let actions: SqlEditorPopupAction[] = null;
  export let selectedIndex = 0;
  export let message: string = null;

  const MAX_COLUMNS = 60;

  const dispatch = createEventDispatcher<{ runAction: SqlEditorPopupAction }>();

  let element: HTMLElement;
  let adjustedLeft: number = null;
  let adjustedTop: number = null;

  onMount(() => {
    const rect = element.getBoundingClientRect();
    if (rect.bottom > window.innerHeight && anchorTop - rect.height > 0) {
      adjustedTop = anchorTop - rect.height - 2;
    }
    if (rect.right > window.innerWidth) {
      adjustedLeft = Math.max(0, window.innerWidth - rect.width - 8);
    }
  });

  function objectTypeLabel(objectTypeField: string) {
    switch (objectTypeField) {
      case 'tables':
        return _t('sqlEditor.quickDoc.table', { defaultMessage: 'table' });
      case 'views':
        return _t('sqlEditor.quickDoc.view', { defaultMessage: 'view' });
      case 'matviews':
        return _t('sqlEditor.quickDoc.matview', { defaultMessage: 'materialized view' });
      case 'procedures':
        return _t('sqlEditor.quickDoc.procedure', { defaultMessage: 'procedure' });
      case 'functions':
        return _t('sqlEditor.quickDoc.function', { defaultMessage: 'function' });
    }
    return objectTypeField;
  }

  function fullName(object) {
    return object.schemaName ? `${object.schemaName}.${object.pureName}` : object.pureName;
  }

  function isPrimaryKey(object, columnName) {
    return !!object.primaryKey?.columns?.find(x => x.columnName == columnName);
  }

  function findForeignKey(object, columnName) {
    return (object.foreignKeys || []).find(fk => fk.columns.find(x => x.columnName == columnName));
  }

  function formatForeignKeyTarget(fk, columnName = null) {
    const columns = columnName
      ? fk.columns.filter(x => x.columnName == columnName).map(x => x.refColumnName)
      : fk.columns.map(x => x.refColumnName);
    return `${fk.refTableName}(${columns.join(', ')})`;
  }

  function columnFlags(object, column) {
    return _.compact([
      isPrimaryKey(object, column.columnName) && 'PK',
      findForeignKey(object, column.columnName) && 'FK',
      column.notNull && 'NOT NULL',
      column.autoIncrement && 'AUTO INCREMENT',
    ]).join(' ');
  }

  $: object = documentation?.object;
  $: column = documentation?.column;
  $: columnForeignKey = object && column ? findForeignKey(object, column.columnName) : null;
</script>

<div
  class="popup"
  bind:this={element}
  style:left={`${adjustedLeft ?? left}px`}
  style:top={`${adjustedTop ?? top}px`}
  on:mousedown|preventDefault
  role={actions ? 'listbox' : 'tooltip'}
  data-testid="SqlEditorPopup_container"
>
  {#if message}
    <div class="message" data-testid="SqlEditorPopup_message">{message}</div>
  {:else if actions}
    {#each actions as action, index}
      <!-- keyboard is handled by the SQL editor, which keeps focus while the popup is open -->
      <!-- svelte-ignore a11y-click-events-have-key-events -->
      <div
        class="action"
        class:selected={index == selectedIndex}
        role="option"
        aria-selected={index == selectedIndex}
        tabindex="-1"
        on:click={() => dispatch('runAction', action)}
        data-testid={`SqlEditorPopup_action_${index}`}
      >
        <FontIcon icon="img tip" padRight />
        {action.text}
      </div>
    {/each}
  {:else if object}
    <div class="doc" data-testid="SqlEditorPopup_documentation">
      <div class="header">
        <FontIcon icon={column ? 'img column' : databaseObjectIcons[documentation.objectTypeField]} padRight />
        <span class="name">{column ? `${fullName(object)}.${column.columnName}` : fullName(object)}</span>
        <span class="kind">
          {column ? _t('sqlEditor.quickDoc.column', { defaultMessage: 'column' }) : objectTypeLabel(documentation.objectTypeField)}
        </span>
      </div>

      {#if column}
        <div class="code">
          {column.displayedDataType || column.dataType}
          {columnFlags(object, column)}
          {#if column.defaultValue != null}
            DEFAULT {column.defaultValue}
          {/if}
          {#if column.computedExpression}
            AS {column.computedExpression}
          {/if}
        </div>
        {#if columnForeignKey}
          <div class="line">→ {formatForeignKeyTarget(columnForeignKey, column.columnName)}</div>
        {/if}
        {#if column.columnComment}
          <div class="comment">{column.columnComment}</div>
        {/if}
      {:else}
        {#if object.objectComment}
          <div class="comment">{object.objectComment}</div>
        {/if}
        {#if object.tableRowCount != null}
          <div class="line grayed">
            {_t('sqlEditor.quickDoc.rows', { defaultMessage: 'Rows' })}: {Number(object.tableRowCount).toLocaleString()}
          </div>
        {/if}

        {#if object.columns?.length > 0}
          <table>
            {#each object.columns.slice(0, MAX_COLUMNS) as col}
              {@const fk = findForeignKey(object, col.columnName)}
              <tr>
                <td class:pk={isPrimaryKey(object, col.columnName)}>{col.columnName}</td>
                <td class="grayed">{col.displayedDataType || col.dataType}</td>
                <td class="grayed">
                  {columnFlags(object, col)}
                  {#if fk}→ {formatForeignKeyTarget(fk, col.columnName)}{/if}
                </td>
              </tr>
            {/each}
          </table>
          {#if object.columns.length > MAX_COLUMNS}
            <div class="line grayed">… +{object.columns.length - MAX_COLUMNS}</div>
          {/if}
        {/if}

        {#if object.dependencies?.length > 0}
          <div class="section">
            {_t('sqlEditor.quickDoc.referencedBy', { defaultMessage: 'Referenced by' })}
          </div>
          {#each object.dependencies as dep}
            <div class="line grayed">
              {dep.pureName}({dep.columns.map(x => x.columnName).join(', ')})
            </div>
          {/each}
        {/if}

        {#if object.parameters?.length > 0}
          <div class="section">{_t('sqlEditor.quickDoc.parameters', { defaultMessage: 'Parameters' })}</div>
          {#each object.parameters as param}
            <div class="line">
              {param.parameterName || ''}
              <span class="grayed">{param.dataType} {param.parameterMode || ''}</span>
            </div>
          {/each}
        {/if}
        {#if object.returnType}
          <div class="line grayed">RETURNS {object.returnType}</div>
        {/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  .popup {
    position: fixed;
    z-index: 1050;
    background-color: var(--theme-toolstrip-button-background);
    border: var(--theme-toolstrip-button-border);
    border-radius: var(--dim-radius-lg);
    box-shadow: var(--theme-popup-shadow);
    color: var(--theme-generic-font);
    font-size: 13px;
    padding: 4px;
    max-width: min(640px, calc(100vw - 16px));
    max-height: 50vh;
    overflow: auto;
    cursor: default;
  }

  .message {
    padding: 4px 8px;
    color: var(--theme-generic-font-grayed);
  }

  .action {
    padding: 4px 12px 4px 8px;
    border-radius: var(--dim-radius-sm);
    white-space: nowrap;
  }

  .action.selected,
  .action:hover {
    background-color: var(--theme-toolstrip-button-background-active);
  }

  .doc {
    padding: 4px 8px;
  }

  .header {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-bottom: 4px;
  }

  .name {
    font-weight: bold;
  }

  .kind,
  .grayed {
    color: var(--theme-generic-font-grayed);
  }

  .kind {
    margin-left: 8px;
  }

  .code {
    font-family: monospace;
    margin-bottom: 4px;
  }

  .comment {
    font-style: italic;
    margin-bottom: 4px;
    white-space: pre-wrap;
  }

  .section {
    margin-top: 6px;
    font-weight: bold;
  }

  table {
    border-collapse: collapse;
    font-family: monospace;
  }

  td {
    padding: 1px 12px 1px 0;
    white-space: nowrap;
    vertical-align: top;
  }

  td.pk {
    font-weight: bold;
  }
</style>
