// Lightweight reactive state store for the browser chrome & inspector UI.

const initialState = {
  activeTabId: null,
  tabs: [],
  inspectorVisible: true,
  dockMode: "right", // "right" | "bottom"
  splitRatio: 0.58,
  activeInspectorTab: "overview",
  pickMode: false,
  appInfo: null
};

class Store {
  constructor(seed) {
    this.state = { ...seed };
    this.listeners = new Set();
  }

  getState() {
    return this.state;
  }

  getActiveTab() {
    return this.state.tabs.find(tab => tab.id === this.state.activeTabId) || null;
  }

  setState(patch) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const store = new Store(initialState);
