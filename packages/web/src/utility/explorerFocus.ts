// Keyboard focus movement between the database explorer (connection tree, table list) and the open tab,
// similar to DataGrip (Cmd+1 = Database Explorer, Esc = back to the editor).

import { tick } from 'svelte';
import { getActiveTabId, openedTabs, selectedWidget, visibleWidgetSideBar } from '../stores';

export type ExplorerPane = 'connections' | 'objects';

export interface ExplorerFocusTarget {
  pane: ExplorerPane;
  isVisible: () => boolean;
  containsFocus: () => boolean;
  focus: () => void;
}

const targets: ExplorerFocusTarget[] = [];

export function registerExplorerFocusTarget(target: ExplorerFocusTarget) {
  targets.push(target);
  return () => {
    const index = targets.indexOf(target);
    if (index >= 0) targets.splice(index, 1);
  };
}

function findVisible(pane: ExplorerPane) {
  return targets.find(x => x.pane == pane && x.isVisible());
}

/**
 * Focuses the table list; when it is already focused, switches to the connection tree and back.
 */
export async function focusDatabaseExplorer() {
  visibleWidgetSideBar.set(true);
  selectedWidget.set('database');
  await tick();

  const objects = findVisible('objects');
  const connections = findVisible('connections');
  if (objects?.containsFocus() && connections) {
    connections.focus();
  } else if (objects) {
    objects.focus();
  } else {
    connections?.focus();
  }
}

/** Moves keyboard focus into the active tab (data grid, SQL editor...). */
export async function focusActiveTabContent() {
  const tabid = getActiveTabId();
  if (!tabid) return;
  // tab content focuses itself when its "focused" flag turns on, so reset it first
  openedTabs.update(tabs => tabs.map(x => (x.tabid == tabid ? { ...x, focused: false } : x)));
  await tick();
  openedTabs.update(tabs => tabs.map(x => (x.tabid == tabid ? { ...x, focused: true } : x)));
}

/**
 * Shows a widget in the left panel (DataGrip-like tool windows: Cmd+1 explorer, Cmd+2 files, Cmd+3 history).
 * Used when the vertical icon bar is hidden.
 */
export async function showSidebarWidget(name: string) {
  if (name == 'database') {
    await focusDatabaseExplorer();
    return;
  }
  visibleWidgetSideBar.set(true);
  selectedWidget.set(name);
  await tick();
  // files and history have a search box on top, so typing searches right away
  // (the widget content renders a moment later, so wait for it shortly)
  for (let attempt = 0; attempt < 20; attempt++) {
    // the database widget stays mounted (hidden), so only a visible input counts
    const input = Array.from(document.querySelectorAll('.leftpanel input:not([type="checkbox"])')).find(
      (x: HTMLElement) => !!x.offsetParent
    ) as HTMLInputElement;
    if (input) {
      input.focus();
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
