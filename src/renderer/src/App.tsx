import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Columns3,
  Command,
  CornerDownLeft,
  Download,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Globe,
  History,
  Loader2,
  PanelLeft,
  Pin,
  PinOff,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Store,
  Trash2,
  X,
  type LucideIcon
} from 'lucide-react'
import { CSSProperties, FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react'

type Tab = {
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
}

type HistoryEntry = { id: string; url: string; title: string; ts: number }

type TabGroup = {
  id: string
  title: string
  color: string
}

type BrowserState = {
  activeTabId: string | null
  tabs: Tab[]
  groups: TabGroup[]
}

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

// Sidebar width is user-adjustable (drag handle) and persisted.
const LEFT_DEFAULT = 248
const LEFT_MIN = 200
const LEFT_MAX = 380
const TOP_HEIGHT = 44 // Dia's thin top bar

const clamp = (n: number, min: number, max: number): number => Math.max(min, Math.min(max, Math.round(n)))

function readStoredWidth(key: string, fallback: number): number {
  const value = Number(localStorage.getItem(key))
  return Number.isFinite(value) && value > 0 ? value : fallback
}

const QUICK_LINKS = [
  { label: 'Google', url: 'https://www.google.com' },
  { label: 'YouTube', url: 'https://www.youtube.com' },
  { label: 'GitHub', url: 'https://github.com' },
  { label: 'Wikipedia', url: 'https://www.wikipedia.org' },
  { label: 'Reddit', url: 'https://www.reddit.com' },
  { label: 'Maps', url: 'https://maps.google.com' }
]

const SHORTCUTS: Array<{ keys: string; label: string }> = [
  { keys: '⌘T', label: 'Command palette / new tab' },
  { keys: '⌘L', label: 'Focus address bar' },
  { keys: '⌘B', label: 'Toggle sidebar' },
  { keys: '⌘Y', label: 'History' },
  { keys: '⌘F', label: 'Find in page' },
  { keys: '⌘R', label: 'Reload page' },
  { keys: '⌘W', label: 'Close tab' },
  { keys: '⌘ [ / ]', label: 'Back / forward' },
  { keys: '⌘ + / − / 0', label: 'Zoom in / out / reset' },
  { keys: '⌘ 1–9', label: 'Jump to tab' }
]

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 5) return 'Working late'
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  if (hour < 22) return 'Good evening'
  return 'Good night'
}

function activeTabFromState(state: BrowserState): Tab | undefined {
  return state.tabs.find((tab) => tab.id === state.activeTabId)
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

function relativeTime(ts: number): string {
  const diff = Date.now() - ts
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.floor(hr / 24)
  if (day < 7) return `${day}d ago`
  return new Date(ts).toLocaleDateString()
}

// Make role="button" spans operable by keyboard (Enter/Space), matching their click.
function activateOnKey(run: () => void) {
  return (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      run()
    }
  }
}

function urlForDisplay(url: string): string {
  try {
    const parsed = new URL(url)
    return parsed.hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

// Dia signature: derive a subtle chrome tint from the page's theme-color.
// Near-white pages fall back to the neutral active state (no tint).
function tabAccent(themeColor?: string): { bg: string; line: string } | null {
  if (!themeColor) return null
  let r: number
  let g: number
  let b: number
  const rgb = themeColor.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i)
  if (rgb) {
    r = Number(rgb[1])
    g = Number(rgb[2])
    b = Number(rgb[3])
  } else {
    const hex = themeColor.replace('#', '')
    if (/^[0-9a-f]{6}$/i.test(hex)) {
      r = parseInt(hex.slice(0, 2), 16)
      g = parseInt(hex.slice(2, 4), 16)
      b = parseInt(hex.slice(4, 6), 16)
    } else if (/^[0-9a-f]{3}$/i.test(hex)) {
      r = parseInt(hex[0] + hex[0], 16)
      g = parseInt(hex[1] + hex[1], 16)
      b = parseInt(hex[2] + hex[2], 16)
    } else {
      return null
    }
  }
  if (r > 244 && g > 244 && b > 244) return null
  return { bg: `rgba(${r}, ${g}, ${b}, 0.14)`, line: `rgb(${r}, ${g}, ${b})` }
}

function App(): JSX.Element {
  const [browserState, setBrowserState] = useState<BrowserState>({ activeTabId: null, tabs: [], groups: [] })
  const [input, setInput] = useState('')
  // Sidebar hidden by default (minimal browser); reopen via ⌘B or the topbar.
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [leftWidth, setLeftWidth] = useState(() => clamp(readStoredWidth('dia2.leftWidth', LEFT_DEFAULT), LEFT_MIN, LEFT_MAX))
  const [drag, setDrag] = useState(false)
  const [extOpen, setExtOpen] = useState(false)
  const [extensions, setExtensions] = useState<Array<{ id: string; name: string; version: string; path: string }>>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyItems, setHistoryItems] = useState<HistoryEntry[]>([])
  const [historyQuery, setHistoryQuery] = useState('')
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [downloads, setDownloads] = useState<DownloadItem[]>([])
  const [downloadsOpen, setDownloadsOpen] = useState(false)
  const [downloadBounce, setDownloadBounce] = useState(false)
  const [omniboxFocused, setOmniboxFocused] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteQuery, setPaletteQuery] = useState('')
  const [paletteIndex, setPaletteIndex] = useState(0)
  const [startInput, setStartInput] = useState('')
  const [findOpen, setFindOpen] = useState(false)
  const [findText, setFindText] = useState('')
  const [findResult, setFindResult] = useState({ matches: 0, active: 0 })

  const omniboxRef = useRef<HTMLInputElement>(null)
  const paletteInputRef = useRef<HTMLInputElement>(null)
  const findInputRef = useRef<HTMLInputElement>(null)

  const activeTab = useMemo(() => activeTabFromState(browserState), [browserState])

  useEffect(() => {
    window.dia.browser.getState().then(setBrowserState)
    return window.dia.browser.onState((state) => {
      setBrowserState(state)
      const nextActive = activeTabFromState(state)
      if (nextActive) setInput(nextActive.url)
    })
  }, [])

  useEffect(() => {
    if (activeTab) setInput(activeTab.url)
  }, [activeTab?.id, activeTab?.url])

  useEffect(() => {
    const syncLayout = (): void => {
      window.dia.browser.setLayout({
        leftWidth: sidebarOpen ? leftWidth : 0,
        rightWidth: 0,
        // The findbar can't overlay the native web view (it renders on top), so
        // push the page down to reserve a strip for it while find is open.
        topHeight: TOP_HEIGHT + (findOpen ? 44 : 0)
      })
    }

    syncLayout()
    window.addEventListener('resize', syncLayout)
    return () => window.removeEventListener('resize', syncLayout)
  }, [sidebarOpen, leftWidth, findOpen])

  // Drag-to-resize the sidebar. A body class locks the cursor + text selection
  // globally so the drag stays smooth even over the native web view boundary.
  useEffect(() => {
    if (!drag) return
    const onMove = (event: MouseEvent): void => setLeftWidth(clamp(event.clientX, LEFT_MIN, LEFT_MAX))
    const onUp = (): void => setDrag(false)
    document.body.classList.add('is-resizing')
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      document.body.classList.remove('is-resizing')
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [drag])

  useEffect(() => {
    localStorage.setItem('dia2.leftWidth', String(leftWidth))
  }, [leftWidth])

  useEffect(() => {
    window.dia.extensions.list().then(setExtensions)
  }, [])

  // Downloads: live list + a bounce animation on the button when one begins (Dia-style).
  useEffect(() => {
    window.dia.downloads.list().then(setDownloads)
    const offList = window.dia.app.onDownloads(setDownloads)
    const offStart = window.dia.app.onDownloadStarted(() => {
      setDownloadBounce(true)
      setTimeout(() => setDownloadBounce(false), 700)
    })
    return () => {
      offList()
      offStart()
    }
  }, [])

  // Re-read the extension list each time the manager opens (catches Web Store installs).
  useEffect(() => {
    if (extOpen) window.dia.extensions.list().then(setExtensions)
  }, [extOpen])

  // Live history search while the history modal is open.
  useEffect(() => {
    if (!historyOpen) return
    window.dia.history.search(historyQuery).then(setHistoryItems)
  }, [historyQuery, historyOpen])

  // Global shortcuts intercepted in main arrive here — they fire even over web pages.
  useEffect(() => {
    return window.dia.app.onShortcut((action) => {
      if (action === 'palette') setPaletteOpen((open) => !open)
      else if (action === 'focus-omnibox') {
        setPaletteOpen(false)
        omniboxRef.current?.focus()
      } else if (action === 'toggle-sidebar') setSidebarOpen((open) => !open)
      else if (action === 'find') {
        setFindOpen(true)
        requestAnimationFrame(() => findInputRef.current?.select())
      } else if (action === 'history') openHistory()
    })
  }, [])

  useEffect(() => {
    return window.dia.app.onFindResult(setFindResult)
  }, [])

  // The native web view renders ABOVE the renderer DOM, so any full overlay
  // (palette, Extensions, History) would be occluded by the active page. Hide the
  // content view whenever one is open, or when the custom home page is showing.
  useEffect(() => {
    window.dia.browser.setContentVisible(
      !(paletteOpen || extOpen || historyOpen || shortcutsOpen || activeTab?.isStart)
    )
    if (paletteOpen) {
      setPaletteQuery('')
      setPaletteIndex(0)
      requestAnimationFrame(() => paletteInputRef.current?.focus())
    }
  }, [paletteOpen, extOpen, historyOpen, shortcutsOpen, activeTab?.isStart])

  const submitNavigation = (event: FormEvent): void => {
    event.preventDefault()
    window.dia.browser.navigate(input, browserState.activeTabId ?? undefined)
  }

  // ── Home page ──────────────────────────────────────────────
  const submitStart = (event: FormEvent): void => {
    event.preventDefault()
    if (!startInput.trim()) return
    window.dia.browser.navigate(startInput, browserState.activeTabId ?? undefined)
    setStartInput('')
  }

  // ── Find in page ───────────────────────────────────────────
  const runFind = (text: string): void => {
    setFindText(text)
    if (text) {
      window.dia.browser.find(text, true, false)
    } else {
      window.dia.browser.stopFind()
      setFindResult({ matches: 0, active: 0 })
    }
  }

  const findNav = (forward: boolean): void => {
    if (findText) window.dia.browser.find(findText, forward, true)
  }

  const closeFind = (): void => {
    setFindOpen(false)
    window.dia.browser.stopFind()
    setFindResult({ matches: 0, active: 0 })
  }

  const onFindKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault()
      findNav(!event.shiftKey)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closeFind()
    }
  }

  // ── Downloads ──────────────────────────────────────────────
  const activeDownloads = downloads.filter((d) => d.state === 'progressing')
  const downloadProgress =
    activeDownloads.length > 0
      ? activeDownloads.reduce((sum, d) => sum + (d.totalBytes > 0 ? d.receivedBytes / d.totalBytes : 0), 0) /
        activeDownloads.length
      : 0

  // ── Extensions ─────────────────────────────────────────────
  const addExtension = async (): Promise<void> => {
    setExtensions(await window.dia.extensions.add())
  }

  const removeExtension = async (id: string): Promise<void> => {
    setExtensions(await window.dia.extensions.remove(id))
  }

  const openStore = (): void => {
    window.dia.extensions.openStore()
    setExtOpen(false)
  }

  // ── History ────────────────────────────────────────────────
  const openHistory = (): void => {
    setHistoryQuery('')
    setHistoryOpen(true)
    window.dia.history.list().then(setHistoryItems)
  }

  const clearHistory = async (): Promise<void> => {
    setHistoryItems(await window.dia.history.clear())
  }

  const openHistoryEntry = (url: string): void => {
    // Reuse the current tab if it's an empty new-tab page; otherwise open a new one.
    if (activeTab?.isStart) window.dia.browser.navigate(url, browserState.activeTabId ?? undefined)
    else window.dia.browser.createTab(url)
    setHistoryOpen(false)
  }

  // Cycle a tab through: ungrouped → group 1 → group 2 → … → ungrouped.
  // With no groups yet, the first click creates one seeded with this tab.
  const cycleTabGroup = (tab: Tab): void => {
    const order = [null, ...browserState.groups.map((group) => group.id)]
    if (order.length === 1) {
      window.dia.browser.createGroup(tab.id)
      return
    }
    const current = order.indexOf(tab.groupId ?? null)
    const next = order[(current + 1) % order.length]
    window.dia.browser.setTabGroup(tab.id, next)
  }

  // ── Command palette (⌘T) ──────────────────────────────────
  type PaletteItem = { id: string; label: string; sub?: string; hint?: string; icon: LucideIcon; run: () => void }

  const commandActions: PaletteItem[] = useMemo(
    () => [
      { id: 'cmd-new-tab', label: 'New Tab', icon: Plus, run: () => window.dia.browser.createTab() },
      { id: 'cmd-sidebar', label: 'Toggle Sidebar', hint: '⌘B', icon: PanelLeft, run: () => setSidebarOpen((o) => !o) },
      {
        id: 'cmd-downloads',
        label: 'Downloads',
        icon: Download,
        run: () => setDownloadsOpen((o) => !o)
      },
      {
        id: 'cmd-find',
        label: 'Find in Page',
        hint: '⌘F',
        icon: Search,
        run: () => {
          setFindOpen(true)
          requestAnimationFrame(() => findInputRef.current?.select())
        }
      },
      { id: 'cmd-history', label: 'History', hint: '⌘Y', icon: History, run: openHistory },
      {
        id: 'cmd-pin',
        label: activeTab?.pinned ? 'Unpin Tab' : 'Pin Tab',
        icon: activeTab?.pinned ? PinOff : Pin,
        run: () => browserState.activeTabId && window.dia.browser.togglePin(browserState.activeTabId)
      },
      { id: 'cmd-extensions', label: 'Manage Extensions', icon: Puzzle, run: () => setExtOpen(true) },
      { id: 'cmd-shortcuts', label: 'Keyboard Shortcuts', icon: Command, run: () => setShortcutsOpen(true) },
      { id: 'cmd-reload', label: 'Reload Page', hint: '⌘R', icon: RefreshCw, run: () => window.dia.browser.reload() },
      {
        id: 'cmd-close',
        label: 'Close Tab',
        hint: '⌘W',
        icon: X,
        run: () => browserState.activeTabId && window.dia.browser.closeTab(browserState.activeTabId)
      }
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [browserState.activeTabId, activeTab?.pinned]
  )

  const paletteItems: PaletteItem[] = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase()
    const items: PaletteItem[] = []

    if (paletteQuery.trim()) {
      const looksUrl = /\.\w{2,}/.test(paletteQuery) || paletteQuery.includes('://')
      items.push({
        id: 'go',
        label: paletteQuery,
        sub: looksUrl ? 'Open site' : 'Search the web',
        icon: looksUrl ? Globe : Search,
        run: () => window.dia.browser.createTab(paletteQuery)
      })
    }

    for (const tab of browserState.tabs) {
      if (!q || `${tab.title} ${tab.url}`.toLowerCase().includes(q)) {
        items.push({
          id: `tab-${tab.id}`,
          label: tab.title || 'Untitled',
          sub: urlForDisplay(tab.url),
          icon: Columns3,
          run: () => window.dia.browser.activateTab(tab.id)
        })
      }
    }

    for (const cmd of commandActions) {
      if (!q || cmd.label.toLowerCase().includes(q)) items.push(cmd)
    }

    return items
  }, [paletteQuery, browserState.tabs, commandActions])

  const runPaletteItem = (item?: PaletteItem): void => {
    if (!item) return
    item.run()
    setPaletteOpen(false)
  }

  const onPaletteKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setPaletteIndex((i) => Math.min(i + 1, paletteItems.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setPaletteIndex((i) => Math.max(i - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      runPaletteItem(paletteItems[paletteIndex])
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setPaletteOpen(false)
    }
  }

  const renderTab = (tab: Tab): JSX.Element => {
    const isActive = tab.id === browserState.activeTabId
    const accent = isActive ? tabAccent(tab.themeColor) : null
    return (
    <button
      key={tab.id}
      className={`tab-item ${isActive ? 'is-active' : ''} ${tab.discarded ? 'is-discarded' : ''}`}
      title={tab.discarded ? 'Sleeping to save memory — click to wake' : undefined}
      style={accent ? ({ background: accent.bg, '--tab-accent': accent.line } as CSSProperties) : undefined}
      onClick={() => window.dia.browser.activateTab(tab.id)}
    >
      <span className="favicon">
        {tab.isLoading ? (
          <Loader2 size={14} className="animate-spin" />
        ) : tab.favicon ? (
          <img src={tab.favicon} alt="" />
        ) : (
          <Columns3 size={14} />
        )}
      </span>
      <span className="tab-text">
        <span className="tab-title">{tab.title || 'Untitled'}</span>
        <span className="tab-url">{urlForDisplay(tab.url)}</span>
      </span>
      <span
        className="tab-group-toggle"
        role="button"
        tabIndex={0}
        title="Move to group"
        onKeyDown={activateOnKey(() => cycleTabGroup(tab))}
        onClick={(event) => {
          event.stopPropagation()
          cycleTabGroup(tab)
        }}
      >
        <FolderInput size={13} />
      </span>
      <span
        className="tab-pin"
        role="button"
        tabIndex={0}
        title="Pin tab"
        onKeyDown={activateOnKey(() => window.dia.browser.togglePin(tab.id))}
        onClick={(event) => {
          event.stopPropagation()
          window.dia.browser.togglePin(tab.id)
        }}
      >
        <Pin size={13} />
      </span>
      <span
        className="tab-close"
        role="button"
        tabIndex={0}
        title="Close tab"
        onKeyDown={activateOnKey(() => window.dia.browser.closeTab(tab.id))}
        onClick={(event) => {
          event.stopPropagation()
          window.dia.browser.closeTab(tab.id)
        }}
      >
        <X size={13} />
      </span>
    </button>
    )
  }

  // Pinned tabs live in a compact grid at the top of the sidebar (Arc-style);
  // they're excluded from the group/ungrouped lists below.
  const renderPinnedTile = (tab: Tab): JSX.Element => {
    const isActive = tab.id === browserState.activeTabId
    return (
      <button
        key={tab.id}
        className={`pinned-tile ${isActive ? 'is-active' : ''}`}
        title={tab.title || urlForDisplay(tab.url)}
        onClick={() => window.dia.browser.activateTab(tab.id)}
      >
        {tab.isLoading ? (
          <Loader2 size={15} className="animate-spin" />
        ) : tab.favicon ? (
          <img src={tab.favicon} alt="" />
        ) : (
          <Globe size={15} />
        )}
        <span
          className="pinned-unpin"
          role="button"
          tabIndex={0}
          title="Unpin"
          onKeyDown={activateOnKey(() => window.dia.browser.togglePin(tab.id))}
          onClick={(event) => {
            event.stopPropagation()
            window.dia.browser.togglePin(tab.id)
          }}
        >
          <X size={11} />
        </span>
      </button>
    )
  }

  const pinnedTabs = browserState.tabs.filter((tab) => tab.pinned)
  const ungroupedTabs = browserState.tabs.filter((tab) => !tab.groupId && !tab.pinned)

  return (
    <div className="app-shell">
      {sidebarOpen ? (
      <aside className="sidebar drag-zone" style={{ width: leftWidth }}>
        {/* Reserve space for the native macOS traffic lights (drawn by the OS). */}
        <div className="titlebar-spacer" />

        <div className="brand-row">
          <div className="brand-mark" aria-hidden="true">
            S
          </div>
          <div>
            <div className="brand-title">Stoic</div>
            <div className="brand-subtitle">Private browser</div>
          </div>
        </div>

        <div className="new-tab-row no-drag">
          <button className="new-tab" onClick={() => window.dia.browser.createTab()}>
            <Plus size={17} />
            New Tab
          </button>
          <button
            className="new-group"
            title="New group from current tab"
            onClick={() => window.dia.browser.createGroup()}
          >
            <FolderPlus size={16} />
          </button>
        </div>

        {pinnedTabs.length > 0 ? (
          <div className="pinned-grid no-drag">{pinnedTabs.map(renderPinnedTile)}</div>
        ) : null}

        <div className="tabs no-drag">
          {browserState.groups.map((group) => {
            const groupTabs = browserState.tabs.filter((tab) => tab.groupId === group.id && !tab.pinned)
            return (
              <div key={group.id} className="tab-group">
                <div className="group-header">
                  <span className="group-dot" style={{ background: group.color, color: group.color }} />
                  <span
                    className="group-name"
                    role="button"
                    tabIndex={0}
                    title="Rename group"
                    onKeyDown={activateOnKey(() => {
                      const next = window.prompt('Rename group', group.title)
                      if (next !== null) window.dia.browser.renameGroup(group.id, next)
                    })}
                    onClick={() => {
                      const next = window.prompt('Rename group', group.title)
                      if (next !== null) window.dia.browser.renameGroup(group.id, next)
                    }}
                  >
                    {group.title}
                  </span>
                  <span className="group-count">{groupTabs.length}</span>
                  <span
                    className="group-disband"
                    role="button"
                    tabIndex={0}
                    title="Disband group"
                    onKeyDown={activateOnKey(() => window.dia.browser.disbandGroup(group.id))}
                    onClick={() => window.dia.browser.disbandGroup(group.id)}
                  >
                    <X size={12} />
                  </span>
                </div>
                {groupTabs.map(renderTab)}
              </div>
            )
          })}

          {browserState.groups.length > 0 && ungroupedTabs.length > 0 ? (
            <div className="section-label">Tabs</div>
          ) : null}
          {ungroupedTabs.map(renderTab)}
        </div>
      </aside>
      ) : null}

      {sidebarOpen ? (
        <div
          className={`resize-handle ${drag ? 'is-dragging' : ''}`}
          style={{ left: leftWidth - 4 }}
          onMouseDown={() => setDrag(true)}
          onDoubleClick={() => setLeftWidth(LEFT_DEFAULT)}
          title="Drag to resize · double-click to reset"
        />
      ) : null}

      <main
        className={`content ${sidebarOpen ? '' : 'no-sidebar'}`}
        style={{ left: sidebarOpen ? leftWidth : 0, right: 0 }}
      >
        <header className="topbar drag-zone" style={{ height: TOP_HEIGHT }}>
          <div className="nav-buttons no-drag">
            <button
              className="icon-button sidebar-toggle"
              title={sidebarOpen ? 'Hide sidebar (⌘B)' : 'Show sidebar (⌘B)'}
              aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
              onClick={() => setSidebarOpen((open) => !open)}
            >
              <PanelLeft size={16} />
              {/* Ambient tab count so hidden tabs aren't invisible. */}
              {!sidebarOpen && browserState.tabs.length > 1 ? (
                <span className="tab-count-badge">{browserState.tabs.length}</span>
              ) : null}
            </button>
            <button
              className="icon-button"
              disabled={!activeTab?.canGoBack}
              onClick={() => window.dia.browser.goBack()}
              aria-label="Back"
            >
              <ArrowLeft size={17} />
            </button>
            <button
              className="icon-button"
              disabled={!activeTab?.canGoForward}
              onClick={() => window.dia.browser.goForward()}
              aria-label="Forward"
            >
              <ArrowRight size={17} />
            </button>
            <button className="icon-button" onClick={() => window.dia.browser.reload()} aria-label="Reload">
              <RefreshCw size={16} />
            </button>
            {/* Persistent new-tab affordance — reachable even with the sidebar hidden. */}
            <button
              className="icon-button"
              title="New tab"
              aria-label="New tab"
              onClick={() => window.dia.browser.createTab()}
            >
              <Plus size={17} />
            </button>
          </div>

          <form className={`omnibox no-drag ${omniboxFocused ? '' : 'is-idle'}`} onSubmit={submitNavigation}>
            <Search size={16} />
            <input
              ref={omniboxRef}
              value={omniboxFocused ? input : activeTab ? activeTab.title || urlForDisplay(activeTab.url) : input}
              onChange={(event) => setInput(event.target.value)}
              onFocus={(event) => {
                setOmniboxFocused(true)
                // On the new-tab page, start empty rather than exposing the dia://start sentinel.
                setInput(activeTab && !activeTab.isStart ? activeTab.url : '')
                requestAnimationFrame(() => event.target.select())
              }}
              onBlur={() => setOmniboxFocused(false)}
              placeholder="Search or enter address"
              spellCheck={false}
            />
          </form>

          <div className="topbar-actions no-drag">
            {/* Downloads button — progressive disclosure: only appears when there ARE
                downloads. Shows a live progress ring and bounces when one begins (Dia). */}
            {downloads.length > 0 ? (
              <button
                className={`icon-button downloads-button ${downloadBounce ? 'is-bouncing' : ''} ${
                  activeDownloads.length > 0 ? 'is-active' : ''
                }`}
                title="Downloads"
                aria-label="Downloads"
                onClick={() => setDownloadsOpen((open) => !open)}
              >
                {activeDownloads.length > 0 ? (
                  <svg className="dl-ring" viewBox="0 0 36 36" width="26" height="26" aria-hidden="true">
                    <circle className="dl-ring-track" cx="18" cy="18" r="15" />
                    <circle
                      className="dl-ring-progress"
                      cx="18"
                      cy="18"
                      r="15"
                      style={{ strokeDashoffset: 94.2 * (1 - downloadProgress) }}
                    />
                  </svg>
                ) : null}
                <Download size={15} className="dl-icon" />
              </button>
            ) : null}
            <button
              className="icon-button"
              title="History (⌘Y)"
              aria-label="History"
              onClick={openHistory}
            >
              <History size={16} />
            </button>
            <button
              className="icon-button"
              title="Extensions"
              aria-label="Extensions"
              onClick={() => setExtOpen(true)}
            >
              <Puzzle size={16} />
            </button>
          </div>
        </header>

        {findOpen ? (
          <div className="findbar">
            <input
              ref={findInputRef}
              className="find-input"
              value={findText}
              onChange={(event) => runFind(event.target.value)}
              onKeyDown={onFindKey}
              placeholder="Find in page"
              spellCheck={false}
            />
            <span className="find-count">
              {findResult.matches ? `${findResult.active}/${findResult.matches}` : findText ? '0/0' : ''}
            </span>
            <button className="find-btn" onClick={() => findNav(false)} aria-label="Previous match">
              <ChevronUp size={15} />
            </button>
            <button className="find-btn" onClick={() => findNav(true)} aria-label="Next match">
              <ChevronDown size={15} />
            </button>
            <button className="find-btn" onClick={closeFind} aria-label="Close find">
              <X size={15} />
            </button>
          </div>
        ) : null}

        {activeTab?.isStart ? (
          <div className="startpage">
            <div className="start-glow" aria-hidden="true" />
            <div className="start-inner">
              {/* §5 device: roman lead word + exactly one true-italic word. */}
              <div className="start-greeting">
                {greeting().split(' ')[0]} <em>{greeting().split(' ').slice(1).join(' ')}</em>.
              </div>
              <div className="start-sub">Search the web, or go somewhere.</div>
              <form className="start-ask" onSubmit={submitStart}>
                <Search size={18} />
                <input
                  autoFocus
                  value={startInput}
                  onChange={(event) => setStartInput(event.target.value)}
                  placeholder="Search or enter a URL…"
                  spellCheck={false}
                />
                {startInput.trim() ? (
                  <button type="submit" className="start-go" aria-label="Go">
                    <ArrowRight size={16} />
                  </button>
                ) : null}
              </form>
              <div className="start-links">
                {QUICK_LINKS.map((link) => (
                  <button
                    key={link.url}
                    className="start-link"
                    onClick={() => window.dia.browser.navigate(link.url, browserState.activeTabId ?? undefined)}
                  >
                    <Globe size={14} />
                    {link.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </main>

      {downloadsOpen ? (
        <div className="popover-backdrop" onMouseDown={() => setDownloadsOpen(false)}>
          <div className="downloads-popover" onMouseDown={(event) => event.stopPropagation()}>
            <div className="dl-head">
              <span className="dl-title">Downloads</span>
              {downloads.length > 0 ? (
                <button
                  className="dl-clear"
                  onClick={async () => setDownloads(await window.dia.downloads.clear())}
                >
                  Clear
                </button>
              ) : null}
            </div>
            {downloads.length === 0 ? (
              <div className="dl-empty">No downloads yet.</div>
            ) : (
              <div className="dl-list">
                {[...downloads].reverse().map((d) => {
                  const pct = d.totalBytes > 0 ? Math.round((d.receivedBytes / d.totalBytes) * 100) : 0
                  return (
                    <div key={d.id} className={`dl-row ${d.state}`}>
                      <span className="dl-file-icon">
                        {d.state === 'progressing' ? (
                          <Loader2 size={15} className="animate-spin" />
                        ) : (
                          <Download size={15} />
                        )}
                      </span>
                      <span className="dl-file-text">
                        <span className="dl-file-name">{d.filename}</span>
                        <span className="dl-file-sub">
                          {d.state === 'progressing'
                            ? `${pct}% · ${formatBytes(d.receivedBytes)}${d.totalBytes ? ` of ${formatBytes(d.totalBytes)}` : ''}`
                            : d.state === 'completed'
                              ? formatBytes(d.receivedBytes)
                              : d.state}
                        </span>
                        {d.state === 'progressing' ? (
                          <span className="dl-bar">
                            <span className="dl-bar-fill" style={{ width: `${pct}%` }} />
                          </span>
                        ) : null}
                      </span>
                      {d.state === 'completed' ? (
                        <span className="dl-actions">
                          <button
                            className="dl-action"
                            title="Open"
                            aria-label="Open"
                            onClick={() => window.dia.downloads.open(d.id)}
                          >
                            <ArrowRight size={14} />
                          </button>
                          <button
                            className="dl-action"
                            title="Show in folder"
                            aria-label="Show in folder"
                            onClick={() => window.dia.downloads.show(d.id)}
                          >
                            <FolderOpen size={14} />
                          </button>
                        </span>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {extOpen ? (
        <div className="modal-backdrop" onMouseDown={() => setExtOpen(false)}>
          <div className="modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <div className="modal-title">Extensions</div>
                <div className="modal-sub">Load unpacked Chrome extensions (with a manifest.json)</div>
              </div>
              <button className="icon-button" onClick={() => setExtOpen(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <div className="ext-list">
              {extensions.length === 0 ? (
                <div className="ext-empty">
                  No extensions loaded yet. Add an unpacked extension folder to get started.
                </div>
              ) : (
                extensions.map((ext) => (
                  <div key={ext.id} className="ext-row">
                    <span className="ext-icon">
                      <Puzzle size={16} />
                    </span>
                    <span className="ext-text">
                      <span className="ext-name">{ext.name}</span>
                      <span className="ext-meta">{ext.version ? `v${ext.version}` : ext.id.slice(0, 12)}</span>
                    </span>
                    <button className="ext-remove" onClick={() => removeExtension(ext.id)} aria-label="Remove">
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="ext-foot">
              <span className="ext-note">Install from the Web Store, or load an unpacked folder.</span>
              <div className="ext-actions">
                <button className="ext-add ghost" onClick={addExtension}>
                  <Plus size={15} />
                  Load unpacked
                </button>
                <button className="ext-add" onClick={openStore}>
                  <Store size={15} />
                  Chrome Web Store
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {historyOpen ? (
        <div className="modal-backdrop" onMouseDown={() => setHistoryOpen(false)}>
          <div className="modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="palette-input">
              <History size={17} />
              <input
                autoFocus
                value={historyQuery}
                onChange={(event) => setHistoryQuery(event.target.value)}
                placeholder="Search history…"
                spellCheck={false}
              />
              <button className="icon-button" onClick={() => setHistoryOpen(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>

            <div className="hist-list">
              {historyItems.length === 0 ? (
                <div className="ext-empty">
                  {historyQuery ? 'No matching history.' : 'No history yet. Pages you visit will show up here.'}
                </div>
              ) : (
                historyItems.map((item) => (
                  <button key={item.id} className="hist-row" onClick={() => openHistoryEntry(item.url)}>
                    <span className="hist-icon">
                      <Globe size={14} />
                    </span>
                    <span className="hist-text">
                      <span className="hist-title">{item.title || item.url}</span>
                      <span className="hist-url">{urlForDisplay(item.url)}</span>
                    </span>
                    <span className="hist-time">{relativeTime(item.ts)}</span>
                  </button>
                ))
              )}
            </div>

            <div className="ext-foot">
              <span className="ext-note">{historyItems.length ? `${historyItems.length} recent entries` : ''}</span>
              <button className="ext-add ghost" onClick={clearHistory} disabled={historyItems.length === 0}>
                <Trash2 size={15} />
                Clear history
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {shortcutsOpen ? (
        <div className="modal-backdrop" onMouseDown={() => setShortcutsOpen(false)}>
          <div className="modal" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <div className="modal-title">Keyboard shortcuts</div>
                <div className="modal-sub">Dia is keyboard-first — these work anywhere, even over a page</div>
              </div>
              <button className="icon-button" onClick={() => setShortcutsOpen(false)} aria-label="Close">
                <X size={16} />
              </button>
            </div>
            <div className="sc-list">
              {SHORTCUTS.map((sc) => (
                <div key={sc.keys} className="sc-row">
                  <span className="sc-label">{sc.label}</span>
                  <kbd className="sc-keys">{sc.keys}</kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {paletteOpen ? (
        <div className="palette-backdrop" onMouseDown={() => setPaletteOpen(false)}>
          <div className="palette" onMouseDown={(event) => event.stopPropagation()}>
            <div className="palette-input">
              <Search size={17} />
              <input
                ref={paletteInputRef}
                value={paletteQuery}
                onChange={(event) => {
                  setPaletteQuery(event.target.value)
                  setPaletteIndex(0)
                }}
                onKeyDown={onPaletteKey}
                placeholder="Search tabs, enter a URL, or run a command…"
                spellCheck={false}
              />
              <kbd className="palette-esc">esc</kbd>
            </div>
            <div className="palette-list">
              {paletteItems.length === 0 ? (
                <div className="palette-empty">No results</div>
              ) : (
                paletteItems.map((item, index) => {
                  const Icon = item.icon
                  return (
                    <button
                      key={item.id}
                      className={`palette-item ${index === paletteIndex ? 'is-active' : ''}`}
                      onMouseMove={() => setPaletteIndex(index)}
                      onClick={() => runPaletteItem(item)}
                    >
                      <Icon size={16} />
                      <span className="palette-item-text">
                        <span className="palette-item-label">{item.label}</span>
                        {item.sub ? <span className="palette-item-sub">{item.sub}</span> : null}
                      </span>
                      {item.hint ? (
                        <kbd className="palette-hint">{item.hint}</kbd>
                      ) : index === paletteIndex ? (
                        <CornerDownLeft size={14} className="palette-enter" />
                      ) : null}
                    </button>
                  )
                })
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default App
