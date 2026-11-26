<script lang="ts" context="module">
  const engineToMode = {
    mssql: 'sqlserver',
    mysql: 'mysql',
    postgres: 'pgsql',
  };

  const MODIFIER_KEY_STRINGS = ['ctrl', 'shift', 'alt', 'meta', 'metaleft', 'metaright', 'command'];
</script>

<script lang="ts">
  import AceEditor from './AceEditor.svelte';
  import * as ace from 'ace-builds/src-noconflict/ace';
  import useEffect from '../utility/useEffect';
  import { getContext } from 'svelte';
  import { findDefaultSchema, findEngineDriver } from 'dbgate-tools';
  import { mountCodeCompletion } from './codeCompletion';
  import { currentEditorWrapEnabled, getCurrentSettings, getExtensions } from '../stores';
  import { getConnectionInfo, getDatabaseInfo, getSchemaList } from '../utility/metadataLoaders';
  import { isCtrlOrCommandKey } from '../utility/common';
  import { handleDatabaseObjectClick } from '../appobj/DatabaseObjectAppObject.svelte';
  import { _t } from '../translations';
  import SqlEditorPopup, { type SqlEditorPopupAction } from './SqlEditorPopup.svelte';
  import {
    buildExpandedColumnList,
    findExpandableStar,
    findSqlIdentifierAt,
    quoteIdentifierIfNeeded,
    resolveQuerySources,
    resolveSqlIdentifier,
    type ResolvedSqlObject,
    type SqlIdentifierAtPosition,
  } from './sqlEditorAssist';

  export let engine = null;
  export let conid = null;
  export let database = null;
  export let readOnly = false;
  // DataGrip-like navigation: Ctrl/Cmd+Click opens the database object under the mouse
  export let enableObjectNavigation = false;

  let domEditor;

  let mode;

  const tabVisible: any = getContext('tabVisible');

  $: {
    const match = (engine || '').match(/^([^@]*)@/);
    mode = engineToMode[match ? match[1] : engine] || 'sql';
  }

  $: enableWrap = $currentEditorWrapEnabled || false;

  export function getEditor(): ace.Editor {
    return domEditor.getEditor();
  }

  export function getCurrentCommandText(): { text: string; line?: number } {
    return domEditor.getCurrentCommandText();
  }

  $: effect = useEffect(() => {
    const editor = domEditor?.getEditor();
    if ($tabVisible && conid && database && !readOnly && editor) {
      return mountCodeCompletion({
        conid,
        database,
        editor,
        getText: () => domEditor.getCodeCompletionCommandText(),
        getSettings: () => getCurrentSettings(),
      });
    }
    return () => {};
  });
  $: $effect;

  // ---------------------------------------------------------------------------------------------
  // database model for navigation, quick documentation and context actions

  interface AssistContext {
    conid: string;
    database: string;
    dbinfo: any;
    driver: any;
    defaultSchema: string;
  }

  let assistContext: AssistContext = null;

  async function refreshAssistContext(): Promise<AssistContext> {
    if (!conid || !database) {
      assistContext = null;
      return null;
    }
    const args = { conid, database };
    const [dbinfo, schemaList, connection] = await Promise.all([
      getDatabaseInfo(args),
      getSchemaList(args),
      getConnectionInfo({ conid }),
    ]);
    const driver = findEngineDriver(connection, getExtensions());
    assistContext = {
      ...args,
      dbinfo,
      driver,
      defaultSchema: findDefaultSchema(schemaList, driver?.dialect),
    };
    return assistContext;
  }

  function isInCommentOrString(row: number, column: number) {
    const token = getEditor()?.session?.getTokenAt(row, column + 1);
    if (!token) return false;
    if (/comment/.test(token.type)) return true;
    return /string/.test(token.type) && token.value?.startsWith("'");
  }

  function resolveAt(row: number, column: number): { resolved: ResolvedSqlObject; identifier: SqlIdentifierAtPosition } {
    const editor = getEditor();
    if (!editor || !assistContext?.dbinfo || assistContext.conid != conid || assistContext.database != database) {
      return null;
    }
    const identifier = findSqlIdentifierAt(editor.session.getLine(row), column);
    if (!identifier || isInCommentOrString(row, identifier.partStart)) return null;
    const resolved = resolveSqlIdentifier(
      identifier,
      assistContext.dbinfo,
      domEditor.getCommandTextAt(row, column),
      assistContext.defaultSchema
    );
    return resolved ? { resolved, identifier } : null;
  }

  function openResolvedObject(resolved: ResolvedSqlObject) {
    handleDatabaseObjectClick({
      ...resolved.object,
      conid,
      database,
      objectTypeField: resolved.objectTypeField,
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Ctrl/Cmd+Click navigation with underline on hover

  function mountObjectNavigation(editor: ace.Editor) {
    let markerId = null;
    let markerKey = null;
    let lastMousePosition = null;

    const clearMarker = () => {
      if (markerId != null) {
        editor.session.removeMarker(markerId);
        markerId = null;
      }
      markerKey = null;
      editor.renderer.setCursorStyle('');
    };

    const updateMarker = () => {
      if (!lastMousePosition) return;
      const { row, column } = lastMousePosition;
      const found = resolveAt(row, column);
      if (!found) {
        clearMarker();
        return;
      }
      const key = `${row}:${found.identifier.partStart}:${found.identifier.partEnd}`;
      if (key == markerKey) return;
      clearMarker();
      markerKey = key;
      markerId = editor.session.addMarker(
        new ace.Range(row, found.identifier.partStart, row, found.identifier.partEnd),
        'ace_sql_navigable',
        'text',
        false
      );
      editor.renderer.setCursorStyle('pointer');
    };

    const handleMouseMove = e => {
      lastMousePosition = e.getDocumentPosition();
      if (isCtrlOrCommandKey(e.domEvent)) updateMarker();
      else if (markerKey) clearMarker();
    };

    const handleMouseDown = e => {
      const domEvent = e.domEvent;
      if (!isCtrlOrCommandKey(domEvent) || domEvent.shiftKey || domEvent.altKey || e.getButton() != 0) return;
      const position = e.getDocumentPosition();
      const found = resolveAt(position.row, position.column);
      // when nothing is resolved, Ace keeps its default behaviour (adding a cursor)
      if (!found) return;
      e.stop();
      clearMarker();
      openResolvedObject(found.resolved);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key == 'Control' || e.key == 'Meta') {
        refreshAssistContext().then(() => {
          if (isCtrlOrCommandKey(e)) updateMarker();
        });
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key == 'Control' || e.key == 'Meta') clearMarker();
    };

    const handleMouseLeave = () => {
      lastMousePosition = null;
      clearMarker();
    };

    refreshAssistContext();
    editor.on('mousemove', handleMouseMove);
    editor.on('mousedown', handleMouseDown, true);
    editor.on('focus', refreshAssistContext);
    editor.container.addEventListener('mouseleave', handleMouseLeave);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      clearMarker();
      editor.off('mousemove', handleMouseMove);
      editor.off('mousedown', handleMouseDown);
      editor.off('focus', refreshAssistContext);
      editor.container.removeEventListener('mouseleave', handleMouseLeave);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }

  $: navigationEffect = useEffect(() => {
    const editor = domEditor?.getEditor();
    if ($tabVisible && enableObjectNavigation && conid && database && editor) {
      return mountObjectNavigation(editor);
    }
    return () => {};
  });
  $: $navigationEffect;

  // ---------------------------------------------------------------------------------------------
  // popup (quick documentation, context actions)

  interface PopupState {
    left: number;
    top: number;
    anchorTop: number;
    documentation?: ResolvedSqlObject;
    actions?: SqlEditorPopupAction[];
    message?: string;
  }

  let popup: PopupState = null;
  let popupSelectedIndex = 0;
  let popupKey = 0;
  let popupEditor: ace.Editor = null;

  function openPopup(row: number, column: number, content: Omit<PopupState, 'left' | 'top' | 'anchorTop'>) {
    const editor = getEditor();
    // when invoked from a menu, focus is elsewhere; the popup is driven by editor keys and closes on blur
    if (!editor.isFocused()) editor.focus();
    const coords = editor.renderer.textToScreenCoordinates(row, column);
    popupSelectedIndex = 0;
    popupKey += 1;
    popup = {
      left: coords.pageX,
      top: coords.pageY + editor.renderer.lineHeight,
      anchorTop: coords.pageY,
      ...content,
    };
    // added on every open (and removed on close), because Ace's setKeyboardHandler (used for vim mode)
    // drops all handlers above the default one; re-adding also moves it to the top of the handler stack
    editor.keyBinding.addKeyboardHandler(popupKeyboardHandler);
    popupEditor = editor;
  }

  function closePopup() {
    popup = null;
    if (popupEditor) {
      popupEditor.keyBinding.removeKeyboardHandler(popupKeyboardHandler);
      popupEditor = null;
    }
  }

  function runPopupAction(action: SqlEditorPopupAction) {
    closePopup();
    action.onClick();
    getEditor()?.focus();
  }

  const popupKeyboardHandler = {
    handleKeyboard: (data, hashId, keyString, keyCode, e) => {
      if (!popup) return undefined;
      if (MODIFIER_KEY_STRINGS.includes(keyString)) return undefined;
      if (keyString == 'esc') {
        closePopup();
        return { command: 'null' };
      }
      const actions = popup.actions || [];
      // hashId 0 = no modifiers (-1 is text input)
      if (hashId == 0 && actions.length > 0) {
        if (keyString == 'up') {
          popupSelectedIndex = (popupSelectedIndex - 1 + actions.length) % actions.length;
          return { command: 'null' };
        }
        if (keyString == 'down') {
          popupSelectedIndex = (popupSelectedIndex + 1) % actions.length;
          return { command: 'null' };
        }
        if (keyString == 'return' || keyString == 'tab') {
          runPopupAction(actions[popupSelectedIndex]);
          return { command: 'null' };
        }
      }
      // any other key closes the popup and is processed normally
      closePopup();
      return undefined;
    },
  };

  $: popupEffect = useEffect(() => {
    const editor = domEditor?.getEditor();
    if (!editor) return () => {};
    editor.on('changeSelection', closePopup);
    editor.on('blur', closePopup);
    editor.session.on('changeScrollTop', closePopup);
    return () => {
      editor.off('changeSelection', closePopup);
      editor.off('blur', closePopup);
      editor.session.off('changeScrollTop', closePopup);
      closePopup();
    };
  });
  $: $popupEffect;

  $: if (!$tabVisible) closePopup();

  // ---------------------------------------------------------------------------------------------
  // commands (called from QueryTab)

  async function resolveAtCursor() {
    await refreshAssistContext();
    const position = getEditor().getCursorPosition();
    return { position, found: resolveAt(position.row, position.column) };
  }

  export async function gotoDeclaration() {
    const { position, found } = await resolveAtCursor();
    if (found) {
      openResolvedObject(found.resolved);
    } else {
      openPopup(position.row, position.column, {
        message: _t('sqlEditor.noDeclaration', { defaultMessage: 'Cannot find declaration to go to' }),
      });
    }
  }

  export async function showQuickDocumentation() {
    const { position, found } = await resolveAtCursor();
    if (found) {
      openPopup(position.row, found.identifier.partStart, { documentation: found.resolved });
    } else {
      openPopup(position.row, position.column, {
        message: _t('sqlEditor.noDocumentation', { defaultMessage: 'No documentation found' }),
      });
    }
  }

  function getExpandColumnListAction(): SqlEditorPopupAction {
    const editor = getEditor();
    const position = editor.getCursorPosition();
    const doc = editor.session.doc;
    const star = findExpandableStar(editor.getValue(), doc.positionToIndex(position, 0));
    if (!star) return null;
    const starPosition = doc.indexToPosition(star.end - 1, 0);
    if (isInCommentOrString(starPosition.row, starPosition.column)) return null;

    const sources = resolveQuerySources(
      domEditor.getCommandTextAt(starPosition.row, starPosition.column),
      assistContext.dbinfo,
      assistContext.defaultSchema
    );
    const columnList = buildExpandedColumnList(star, sources, name =>
      quoteIdentifierIfNeeded(name, assistContext.driver)
    );
    if (!columnList) return null;

    return {
      text: _t('sqlEditor.expandColumnList', { defaultMessage: 'Expand column list' }),
      onClick: () => {
        const start = doc.indexToPosition(star.start, 0);
        const end = doc.indexToPosition(star.end, 0);
        editor.session.replace(new ace.Range(start.row, start.column, end.row, end.column), columnList);
      },
    };
  }

  export async function showContextActions() {
    await refreshAssistContext();
    const editor = getEditor();
    const position = editor.getCursorPosition();
    const actions = !readOnly && assistContext?.dbinfo ? [getExpandColumnListAction()].filter(Boolean) : [];
    if (actions.length > 0) {
      openPopup(position.row, position.column, { actions });
    } else {
      openPopup(position.row, position.column, {
        message: _t('sqlEditor.noContextActions', { defaultMessage: 'No context actions available' }),
      });
    }
  }
</script>

<AceEditor
  {mode}
  {...$$props}
  on:input
  on:focus
  on:blur
  bind:this={domEditor}
  options={{
    ...$$props.options,
    enableBasicAutocompletion: true,
    wrap: enableWrap,
  }}
/>

{#if popup}
  {#key popupKey}
    <SqlEditorPopup
      left={popup.left}
      top={popup.top}
      anchorTop={popup.anchorTop}
      documentation={popup.documentation}
      actions={popup.actions}
      message={popup.message}
      selectedIndex={popupSelectedIndex}
      on:runAction={e => runPopupAction(e.detail)}
    />
  {/key}
{/if}

<style>
  :global(.ace_sql_navigable) {
    position: absolute;
    border-bottom: 1px solid var(--theme-link-foreground);
  }
</style>
