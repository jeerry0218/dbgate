<script lang="ts">
  // Slim header of the left panel, used instead of the vertical icon bar (setting "layout.hideIconBar"):
  // switch between Database / Files / History, main menu and settings.
  import FontIcon from '../icons/FontIcon.svelte';
  import { currentDropDownMenu, visibleHamburgerMenuWidget, visibleSelectedWidget } from '../stores';
  import mainMenuDefinition from '../../../../app/src/mainMenuDefinition';
  import hasPermission from '../utility/hasPermission';
  import openNewTab from '../utility/openNewTab';
  import { formatKeyText } from '../utility/common';
  import { _t, getCurrentTranslations } from '../translations';
  import { showSidebarWidget } from '../utility/explorerFocus';

  let domMainMenu;

  const widgets = [
    {
      name: 'database',
      icon: 'icon database',
      title: _t('widgets.databaseConnections', { defaultMessage: 'Database connections' }),
      keyText: 'CtrlOrCommand+1',
    },
    {
      name: 'file',
      icon: 'icon file',
      title: _t('widgets.favoritesAndSavedFiles', { defaultMessage: 'Favorites & Saved files' }),
      keyText: 'CtrlOrCommand+2',
    },
    {
      name: 'history',
      icon: 'icon history',
      title: _t('widgets.queryHistoryAndClosedTabs', { defaultMessage: 'Query history & Closed tabs' }),
      keyText: 'CtrlOrCommand+3',
    },
  ].filter(x => hasPermission(`widgets/${x.name}`));

  function handleMainMenu() {
    const rect = domMainMenu.getBoundingClientRect();
    const items = mainMenuDefinition({ editMenu: false }, getCurrentTranslations());
    currentDropDownMenu.set({ left: rect.left, top: rect.bottom, items });
  }

  function handleSettings() {
    openNewTab({
      title: 'Settings',
      icon: 'icon settings',
      tabComponent: 'SettingsTab',
      props: {},
    });
  }
</script>

<div class="strip" data-testid="SidebarHeaderStrip">
  {#each widgets as widget}
    <div
      class="button"
      class:selected={$visibleSelectedWidget == widget.name}
      title={`${widget.title} (${formatKeyText(widget.keyText)})`}
      on:click={() => showSidebarWidget(widget.name)}
      data-testid={`SidebarHeaderStrip_${widget.name}`}
    >
      <FontIcon icon={widget.icon} />
    </div>
  {/each}

  <div class="space" />

  {#if $visibleHamburgerMenuWidget}
    <div
      class="button"
      title={_t('widgets.mainMenu', { defaultMessage: 'Main menu' })}
      on:click={handleMainMenu}
      bind:this={domMainMenu}
      data-testid="SidebarHeaderStrip_menu"
    >
      <FontIcon icon="icon menu" />
    </div>
  {/if}
  <div
    class="button"
    title={_t('common.settings', { defaultMessage: 'Settings' })}
    on:click={handleSettings}
    data-testid="SidebarHeaderStrip_settings"
  >
    <FontIcon icon="icon settings" />
  </div>
</div>

<style>
  .strip {
    display: flex;
    align-items: center;
    height: 28px;
    min-height: 28px;
    padding: 0 4px;
    border-bottom: var(--theme-sidebar-border);
    background-color: var(--theme-sidebar-background);
  }
  .space {
    flex: 1;
  }
  .button {
    font-size: 13pt;
    width: 28px;
    height: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--dim-radius-sm);
    color: var(--theme-sidebar-foreground-button);
    cursor: pointer;
  }
  .button:hover {
    background-color: var(--theme-sidebar-background-hover);
    color: var(--theme-sidebar-foreground);
  }
  .button.selected {
    background-color: var(--theme-sidebar-background-active);
    color: var(--theme-sidebar-foreground);
  }
</style>
