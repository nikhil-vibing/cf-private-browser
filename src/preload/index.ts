import { contextBridge, ipcRenderer } from 'electron'

type BrowserState = {
  activeTabId: string | null
  tabs: Array<{
    id: string
    title: string
    url: string
    favicon?: string
    groupId?: string
    themeColor?: string
    isStart: boolean
    pinned: boolean
    discarded: boolean
    isLoading: boolean
    canGoBack: boolean
    canGoForward: boolean
  }>
  groups: Array<{ id: string; title: string; color: string }>
}

type HistoryEntry = { id: string; url: string; title: string; ts: number }
type DownloadItem = {
  id: string
  filename: string
  url: string
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted'
  receivedBytes: number
  totalBytes: number
  savePath: string
  paused: boolean
}

const api = {
  browser: {
    getState: () => ipcRenderer.invoke('browser:get-state') as Promise<BrowserState>,
    createTab: (url?: string) => ipcRenderer.invoke('browser:create-tab', url) as Promise<string>,
    activateTab: (tabId: string) => ipcRenderer.invoke('browser:activate-tab', tabId),
    closeTab: (tabId: string) => ipcRenderer.invoke('browser:close-tab', tabId),
    createGroup: (tabId?: string) =>
      ipcRenderer.invoke('browser:create-group', tabId) as Promise<string>,
    setTabGroup: (tabId: string, groupId: string | null) =>
      ipcRenderer.invoke('browser:set-tab-group', tabId, groupId),
    renameGroup: (groupId: string, title: string) =>
      ipcRenderer.invoke('browser:rename-group', groupId, title),
    disbandGroup: (groupId: string) => ipcRenderer.invoke('browser:disband-group', groupId),
    navigate: (input: string, tabId?: string) => ipcRenderer.invoke('browser:navigate', input, tabId),
    togglePin: (tabId: string) => ipcRenderer.invoke('browser:toggle-pin', tabId),
    goBack: () => ipcRenderer.invoke('browser:go-back'),
    goForward: () => ipcRenderer.invoke('browser:go-forward'),
    reload: () => ipcRenderer.invoke('browser:reload'),
    setLayout: (layout: { leftWidth: number; rightWidth: number; topHeight: number }) =>
      ipcRenderer.invoke('browser:set-layout', layout),
    setContentVisible: (visible: boolean) => ipcRenderer.invoke('browser:set-content-visible', visible),
    find: (text: string, forward = true, findNext = false) =>
      ipcRenderer.invoke('browser:find', text, forward, findNext),
    stopFind: () => ipcRenderer.invoke('browser:stop-find'),
    zoom: (direction: 'in' | 'out' | 'reset') => ipcRenderer.invoke('browser:zoom', direction),
    onState: (callback: (state: BrowserState) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: BrowserState) => callback(state)
      ipcRenderer.on('browser:state', listener)
      return () => {
        ipcRenderer.removeListener('browser:state', listener)
      }
    }
  },
  extensions: {
    list: () =>
      ipcRenderer.invoke('extensions:list') as Promise<
        Array<{ id: string; name: string; version: string; path: string }>
      >,
    add: () =>
      ipcRenderer.invoke('extensions:add') as Promise<
        Array<{ id: string; name: string; version: string; path: string }>
      >,
    remove: (id: string) =>
      ipcRenderer.invoke('extensions:remove', id) as Promise<
        Array<{ id: string; name: string; version: string; path: string }>
      >,
    openStore: () => ipcRenderer.invoke('extensions:open-store')
  },
  history: {
    list: () => ipcRenderer.invoke('history:list') as Promise<HistoryEntry[]>,
    search: (query: string) => ipcRenderer.invoke('history:search', query) as Promise<HistoryEntry[]>,
    clear: () => ipcRenderer.invoke('history:clear') as Promise<HistoryEntry[]>
  },
  downloads: {
    list: () => ipcRenderer.invoke('downloads:list') as Promise<DownloadItem[]>,
    open: (id: string) => ipcRenderer.invoke('downloads:open', id),
    show: (id: string) => ipcRenderer.invoke('downloads:show', id),
    clear: () => ipcRenderer.invoke('downloads:clear') as Promise<DownloadItem[]>
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximizeToggle: () => ipcRenderer.invoke('window:maximize-toggle'),
    close: () => ipcRenderer.invoke('window:close')
  },
  app: {
    onShortcut: (callback: (action: string) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, action: string): void => callback(action)
      ipcRenderer.on('app:shortcut', listener)
      return () => {
        ipcRenderer.removeListener('app:shortcut', listener)
      }
    },
    onFindResult: (callback: (result: { matches: number; active: number }) => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        result: { matches: number; active: number }
      ): void => callback(result)
      ipcRenderer.on('app:find-result', listener)
      return () => {
        ipcRenderer.removeListener('app:find-result', listener)
      }
    },
    onDownloads: (callback: (items: DownloadItem[]) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, items: DownloadItem[]): void => callback(items)
      ipcRenderer.on('app:downloads', listener)
      return () => {
        ipcRenderer.removeListener('app:downloads', listener)
      }
    },
    onDownloadStarted: (callback: (info: { id: string; filename: string }) => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        info: { id: string; filename: string }
      ): void => callback(info)
      ipcRenderer.on('app:download-started', listener)
      return () => {
        ipcRenderer.removeListener('app:download-started', listener)
      }
    }
  }
}

contextBridge.exposeInMainWorld('dia', api)

export type DiaApi = typeof api
