import type { DiaApi } from '../../preload'

type BrowserState = Awaited<ReturnType<DiaApi['browser']['getState']>>

function createDevFallback(): DiaApi {
  const listeners = new Set<(state: BrowserState) => void>()
  let state: BrowserState = {
    activeTabId: 'dev_tab',
    tabs: [
      {
        id: 'dev_tab',
        title: 'DIA2 renderer preview',
        url: 'https://example.com',
        isStart: false,
        pinned: false,
        discarded: false,
        isLoading: false,
        canGoBack: false,
        canGoForward: false
      }
    ],
    groups: []
  }

  const emit = (): void => {
    listeners.forEach((listener) => listener(state))
  }

  return {
    browser: {
      getState: async () => state,
      createTab: async (url = 'https://example.com') => {
        const id = `dev_${Date.now().toString(36)}`
        state = {
          ...state,
          activeTabId: id,
          tabs: [
            ...state.tabs,
            {
              id,
              title: 'Preview Tab',
              url,
              isStart: false,
              pinned: false,
              discarded: false,
              isLoading: false,
              canGoBack: false,
              canGoForward: false
            }
          ]
        }
        emit()
        return id
      },
      activateTab: async (tabId: string) => {
        state = { ...state, activeTabId: tabId }
        emit()
      },
      closeTab: async (tabId: string) => {
        const tabs = state.tabs.filter((tab) => tab.id !== tabId)
        state = {
          ...state,
          activeTabId: tabs[0]?.id ?? null,
          tabs
        }
        emit()
      },
      createGroup: async (tabId?: string) => {
        const id = `grp_${Date.now().toString(36)}`
        const seed = tabId ?? state.activeTabId
        state = {
          ...state,
          groups: [...state.groups, { id, title: `Group ${state.groups.length + 1}`, color: '#2fbf8f' }],
          tabs: state.tabs.map((tab) => (tab.id === seed ? { ...tab, groupId: id } : tab))
        }
        emit()
        return id
      },
      setTabGroup: async (tabId: string, groupId: string | null) => {
        state = {
          ...state,
          tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, groupId: groupId ?? undefined } : tab))
        }
        emit()
      },
      renameGroup: async (groupId: string, title: string) => {
        state = {
          ...state,
          groups: state.groups.map((group) => (group.id === groupId ? { ...group, title } : group))
        }
        emit()
      },
      disbandGroup: async (groupId: string) => {
        state = {
          ...state,
          groups: state.groups.filter((group) => group.id !== groupId),
          tabs: state.tabs.map((tab) => (tab.groupId === groupId ? { ...tab, groupId: undefined } : tab))
        }
        emit()
      },
      togglePin: async (tabId: string) => {
        state = {
          ...state,
          tabs: state.tabs.map((tab) => (tab.id === tabId ? { ...tab, pinned: !tab.pinned } : tab))
        }
        emit()
      },
      navigate: async (input: string, tabId?: string) => {
        const activeId = tabId ?? state.activeTabId
        state = {
          ...state,
          tabs: state.tabs.map((tab) =>
            tab.id === activeId
              ? {
                  ...tab,
                  title: input || 'Preview Tab',
                  url: input || tab.url
                }
              : tab
          )
        }
        emit()
      },
      goBack: async () => undefined,
      goForward: async () => undefined,
      reload: async () => undefined,
      setLayout: async () => undefined,
      setContentVisible: async () => undefined,
      find: async () => undefined,
      stopFind: async () => undefined,
      zoom: async () => undefined,
      onState: (callback: (state: BrowserState) => void) => {
        listeners.add(callback)
        callback(state)
        return () => {
          listeners.delete(callback)
        }
      }
    },
    extensions: {
      list: async () => [],
      add: async () => [],
      remove: async () => [],
      openStore: async () => undefined
    },
    history: {
      list: async () => [],
      search: async () => [],
      clear: async () => []
    },
    downloads: {
      list: async () => [],
      open: async () => undefined,
      show: async () => undefined,
      clear: async () => []
    },
    window: {
      minimize: async () => undefined,
      maximizeToggle: async () => undefined,
      close: async () => undefined
    },
    app: {
      onShortcut: () => () => undefined,
      onFindResult: () => () => undefined,
      onDownloads: () => () => undefined,
      onDownloadStarted: () => () => undefined
    }
  }
}

if (!window.dia) {
  window.dia = createDevFallback()
}
