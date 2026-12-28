"use strict";

const { Menu, clipboard } = require("electron");
const { isSafeExternalUrl } = require("../shared/validation");
const { openExternalSafely } = require("./security-guards");

/**
 * Builds and sets the native application menu with browser & inspector shortcuts.
 * @param {object} options
 * @param {() => import("./tab-manager").TabManager} options.getTabManager
 * @param {(command: string) => void} options.sendUiCommand
 */
function buildAppMenu({ getTabManager, sendUiCommand }) {
  const activeId = () => getTabManager()?.activeTabId;

  const template = [
    {
      label: "File",
      submenu: [
        {
          label: "New Tab",
          accelerator: "CmdOrCtrl+T",
          click: () => getTabManager()?.createTab(undefined, { activate: true })
        },
        {
          label: "Close Tab",
          accelerator: "CmdOrCtrl+W",
          click: () => {
            const id = activeId();
            if (id) getTabManager()?.closeTab(id);
          }
        },
        { type: "separator" },
        { role: "quit" }
      ]
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" }
      ]
    },
    {
      label: "View",
      submenu: [
        {
          label: "Focus Address Bar",
          accelerator: "CmdOrCtrl+L",
          click: () => sendUiCommand("focus-address")
        },
        {
          label: "Reload Page",
          accelerator: "CmdOrCtrl+R",
          click: () => {
            const id = activeId();
            if (id) getTabManager()?.reload(id);
          }
        },
        {
          label: "Force Reload",
          accelerator: "CmdOrCtrl+Shift+R",
          click: () => {
            const id = activeId();
            if (id) getTabManager()?.reload(id, { ignoreCache: true });
          }
        },
        { type: "separator" },
        {
          label: "Back",
          accelerator: "Alt+Left",
          click: () => {
            const id = activeId();
            if (id) getTabManager()?.goBack(id);
          }
        },
        {
          label: "Forward",
          accelerator: "Alt+Right",
          click: () => {
            const id = activeId();
            if (id) getTabManager()?.goForward(id);
          }
        },
        {
          label: "Home",
          accelerator: "Alt+Home",
          click: () => {
            const id = activeId();
            if (id) getTabManager()?.goHome(id);
          }
        },
        { type: "separator" },
        {
          label: "Next Tab",
          accelerator: "CmdOrCtrl+Tab",
          click: () => getTabManager()?.cycleTab(1)
        },
        {
          label: "Previous Tab",
          accelerator: "CmdOrCtrl+Shift+Tab",
          click: () => getTabManager()?.cycleTab(-1)
        },
        { type: "separator" },
        {
          label: "Zoom In",
          accelerator: "CmdOrCtrl+=",
          click: () => {
            const id = activeId();
            if (id) getTabManager()?.setZoom(id, "in");
          }
        },
        {
          label: "Zoom Out",
          accelerator: "CmdOrCtrl+-",
          click: () => {
            const id = activeId();
            if (id) getTabManager()?.setZoom(id, "out");
          }
        },
        {
          label: "Reset Zoom",
          accelerator: "CmdOrCtrl+0",
          click: () => {
            const id = activeId();
            if (id) getTabManager()?.setZoom(id, "reset");
          }
        },
        { type: "separator" },
        {
          label: "Pick Element on Page",
          accelerator: "CmdOrCtrl+Shift+C",
          click: () => sendUiCommand("toggle-pick-mode")
        },
        {
          label: "Toggle Inspector Pane",
          accelerator: "CmdOrCtrl+Shift+I",
          click: () => sendUiCommand("toggle-inspector")
        },
        {
          label: "Toggle Dock Orientation",
          accelerator: "CmdOrCtrl+Shift+D",
          click: () => sendUiCommand("toggle-dock")
        },
        { type: "separator" },
        { role: "togglefullscreen" }
      ]
    },
    {
      label: "Help",
      submenu: [
        {
          label: "About WebSource Inspector",
          click: () => sendUiCommand("show-about")
        }
      ]
    }
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

/**
 * Displays a native context menu for an inspected WebContentsView tab.
 * @param {object} options
 * @param {Electron.BrowserWindow} options.window
 * @param {import("./tab-manager").TabManager} options.tabManager
 * @param {Electron.ContextMenuParams} options.params
 * @param {object} options.tab
 * @param {(command: string) => void} options.sendUiCommand
 */
function showTabContextMenu({ window, tabManager, params, tab, sendUiCommand }) {
  if (!window || window.isDestroyed()) return;

  const items = [
    {
      label: "Back",
      enabled: tab.canGoBack,
      click: () => tabManager.goBack(tab.id)
    },
    {
      label: "Forward",
      enabled: tab.canGoForward,
      click: () => tabManager.goForward(tab.id)
    },
    {
      label: "Reload",
      click: () => tabManager.reload(tab.id)
    },
    { type: "separator" }
  ];

  if (params.linkURL && isSafeExternalUrl(params.linkURL)) {
    items.push(
      {
        label: "Open Link in New Tab",
        click: () => tabManager.createTab(params.linkURL, { activate: true })
      },
      {
        label: "Open Link in Default Browser",
        click: () => {
          openExternalSafely(params.linkURL).catch(() => {});
        }
      },
      {
        label: "Copy Link Address",
        click: () => clipboard.writeText(params.linkURL)
      },
      { type: "separator" }
    );
  }

  if (params.selectionText) {
    items.push(
      {
        label: "Copy Selection",
        click: () => clipboard.writeText(params.selectionText)
      },
      { type: "separator" }
    );
  }

  if (isSafeExternalUrl(tab.url)) {
    items.push({
      label: "Open Page in Default Browser",
      click: () => {
        openExternalSafely(tab.url).catch(() => {});
      }
    });
  }

  items.push(
    {
      label: "Inspect Element (Pick)",
      click: () => sendUiCommand("start-pick-mode")
    },
    {
      label: "Open Inspector Panel",
      click: () => sendUiCommand("open-inspector")
    }
  );

  const menu = Menu.buildFromTemplate(items);
  menu.popup({ window });
}

module.exports = {
  buildAppMenu,
  showTabContextMenu
};
