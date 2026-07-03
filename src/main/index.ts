import { app, BrowserWindow, dialog, ipcMain, nativeTheme, session, shell, WebContentsView } from 'electron'
import { installChromeWebStore, uninstallExtension } from 'electron-chrome-web-store'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

type Layout = {
  leftWidth: number
  rightWidth: number
  topHeight: number
}

type BrowserTab = {
  id: string
  title: string
  url: string
  favicon?: string
  groupId?: string
  themeColor?: string
  isStart: boolean
  pinned: boolean
  discarded: boolean
  lastActiveAt: number
  isLoading: boolean
  canGoBack: boolean
  canGoForward: boolean
  // null when the tab is discarded (renderer freed to reclaim RAM); rebuilt on activation.
  view: WebContentsView | null
}

type TabGroup = {
  id: string
  title: string
  color: string
}

const DEFAULT_HOME = 'https://www.google.com'
const START_URL = 'dia://start' // internal sentinel for the custom new-tab / home page
// Both side panels are hidden by default (minimal-browser default), so the initial
// web view spans the full width until the renderer reports its real layout.
// topHeight 44 = Dia's thin, persistent top bar.
const DEFAULT_LAYOUT: Layout = { leftWidth: 0, rightWidth: 0, topHeight: 44 }
const GROUP_COLORS = ['#6ec7b0', '#e0b155', '#e58a6e', '#6f9dee', '#68c58f', '#e0779f']

let mainWindow: BrowserWindow | null = null
let activeTabId: string | null = null
let layout = DEFAULT_LAYOUT
const tabs = new Map<string, BrowserTab>()
const groups = new Map<string, TabGroup>()

function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function normalizeDestination(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return DEFAULT_HOME

  try {
    const withProtocol = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed) ? trimmed : `https://${trimmed}`
    const url = new URL(withProtocol)
    if (trimmed.includes('.') || /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) return url.toString()
  } catch {
    // Fall through to search.
  }

  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`
}

function activeTab(): BrowserTab | undefined {
  return activeTabId ? tabs.get(activeTabId) : undefined
}

function publicState() {
  return {
    activeTabId,
    tabs: [...tabs.values()].map(({ view: _view, lastActiveAt: _lastActiveAt, ...tab }) => tab),
    groups: [...groups.values()]
  }
}

function emitState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('browser:state', publicState())
}

function applyLayout(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const tab = activeTab()
  if (!tab || !tab.view) return

  const [width, height] = mainWindow.getContentSize()
  tab.view.setBounds({
    x: layout.leftWidth,
    y: layout.topHeight,
    width: Math.max(320, width - layout.leftWidth - layout.rightWidth),
    height: Math.max(240, height - layout.topHeight)
  })
}

function attachActiveView(nextTabId: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) return

  const previous = activeTab()
  if (previous?.view) {
    try {
      mainWindow.contentView.removeChildView(previous.view)
    } catch {
      // The view may already be detached during window teardown.
    }
  }

  activeTabId = nextTabId
  const next = activeTab()
  if (!next) return

  // Bring a discarded tab back to life.
  if (!next.view) {
    next.view = buildView(next)
    next.discarded = false
  }
  next.lastActiveAt = Date.now()

  mainWindow.contentView.addChildView(next.view)
  applyLayout()
  emitState()
}

// Build (or rebuild) the native view for a tab and wire all its listeners. Split out
// from createTab so a discarded tab can be brought back to life on activation.
function buildView(tab: BrowserTab): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: true
    }
  })

  const updateNavigationState = (): void => {
    if (view.webContents.isDestroyed()) return
    const current = view.webContents.getURL()
    // A start tab sits on about:blank behind our custom home page — don't let
    // that leak into the omnibox/tab; keep the sentinel until it really navigates.
    if (tab.isStart && (!current || current === 'about:blank')) {
      tab.url = START_URL
      tab.title = 'New Tab'
      tab.canGoBack = false
      tab.canGoForward = false
      emitState()
      return
    }
    tab.url = current || tab.url
    tab.title = view.webContents.getTitle() || tab.title
    tab.canGoBack = view.webContents.navigationHistory.canGoBack()
    tab.canGoForward = view.webContents.navigationHistory.canGoForward()
    emitState()
  }

  registerShortcuts(view.webContents)

  view.webContents.on('found-in-page', (_event, result) => {
    mainWindow?.webContents.send('app:find-result', {
      matches: result.matches,
      active: result.activeMatchOrdinal
    })
  })

  view.webContents.setWindowOpenHandler(({ url }) => {
    // Open links that would spawn a new window (target=_blank, window.open) as tabs.
    createTab(url, true)
    return { action: 'deny' }
  })

  view.webContents.on('page-title-updated', (_event, title) => {
    tab.title = title || tab.title
    emitState()
  })

  view.webContents.on('page-favicon-updated', (_event, favicons) => {
    tab.favicon = favicons[0]
    emitState()
  })

  view.webContents.on('did-start-loading', () => {
    tab.isLoading = true
    updateNavigationState()
  })

  // Dia signature: extend the page's color into the active-tab chrome.
  const captureThemeColor = async (): Promise<void> => {
    if (view.webContents.isDestroyed()) return
    try {
      const color = await view.webContents.executeJavaScript(
        `(() => {
          const meta = document.querySelector('meta[name="theme-color"]')
          const declared = meta && meta.content
          const body = document.body ? getComputedStyle(document.body).backgroundColor : ''
          return declared || body || ''
        })()`,
        true
      )
      tab.themeColor = typeof color === 'string' && color ? color : undefined
      emitState()
    } catch {
      // Page navigated or was destroyed mid-read; ignore.
    }
  }

  view.webContents.on('did-stop-loading', () => {
    tab.isLoading = false
    updateNavigationState()
    void captureThemeColor()
    void recordHistory(tab)
  })

  view.webContents.on('did-navigate', updateNavigationState)
  view.webContents.on('did-navigate-in-page', updateNavigationState)

  view.webContents.on('did-fail-load', (_event, _code, description, failedUrl) => {
    tab.title = description || 'Page failed to load'
    tab.url = failedUrl || tab.url
    tab.isLoading = false
    emitState()
  })

  view.webContents.loadURL(tab.isStart ? 'about:blank' : normalizeDestination(tab.url))
  return view
}

function createTab(destination = DEFAULT_HOME, activate = true): BrowserTab {
  if (!mainWindow) throw new Error('Main window is not ready')

  const isStart = destination === START_URL
  const id = createId('tab')
  const tab: BrowserTab = {
    id,
    title: 'New Tab',
    url: isStart ? START_URL : destination,
    isStart,
    pinned: false,
    discarded: false,
    lastActiveAt: Date.now(),
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    view: null
  }
  tab.view = buildView(tab)
  tabs.set(id, tab)

  if (activate) attachActiveView(id)
  else emitState()

  return tab
}

// ── Tab discarding (Chrome-style "Memory Saver") ───────────
// Reclaims a background tab's renderer process (the dominant RAM cost) by
// destroying its view; the tab's url/title/favicon persist and the page is
// rebuilt on next activation.
const DISCARD_AFTER_MS = Number(process.env.DIA2_DISCARD_MS) || 10 * 60 * 1000

function discardTab(tab: BrowserTab): void {
  if (!tab.view || tab.id === activeTabId || tab.isStart || tab.discarded) return
  try {
    tab.view.webContents.close()
  } catch {
    // Already gone.
  }
  tab.view = null
  tab.discarded = true
  tab.isLoading = false
  console.log(`[MemorySaver] discarded tab ${tab.id} (${tab.url})`)
  emitState()
}

function reapInactiveTabs(): void {
  const now = Date.now()
  for (const tab of tabs.values()) {
    if (tab.id === activeTabId || tab.isStart || tab.discarded || !tab.view) continue
    if (now - tab.lastActiveAt > DISCARD_AFTER_MS) discardTab(tab)
  }
}

function closeTab(tabId: string): void {
  const tab = tabs.get(tabId)
  if (!tab || !mainWindow) return

  const ids = [...tabs.keys()]
  const index = ids.indexOf(tabId)
  const nextId = ids[index + 1] ?? ids[index - 1] ?? null

  if (activeTabId === tabId && tab.view) {
    try {
      mainWindow.contentView.removeChildView(tab.view)
    } catch {
      // Already detached.
    }
    activeTabId = null
  }

  if (tab.view) tab.view.webContents.close()
  tabs.delete(tabId)
  pruneEmptyGroups()

  if (nextId && tabs.has(nextId)) attachActiveView(nextId)
  else if (tabs.size === 0) createTab(START_URL, true)
  else emitState()
}

function pruneEmptyGroups(): void {
  const used = new Set([...tabs.values()].map((tab) => tab.groupId).filter(Boolean))
  for (const id of groups.keys()) {
    if (!used.has(id)) groups.delete(id)
  }
}

function createGroup(tabId?: string): TabGroup {
  const group: TabGroup = {
    id: createId('grp'),
    title: `Group ${groups.size + 1}`,
    color: GROUP_COLORS[groups.size % GROUP_COLORS.length]
  }
  groups.set(group.id, group)

  const seed = tabId ? tabs.get(tabId) : activeTab()
  if (seed) seed.groupId = group.id

  emitState()
  return group
}

function setTabGroup(tabId: string, groupId: string | null): void {
  const tab = tabs.get(tabId)
  if (!tab) return
  tab.groupId = groupId && groups.has(groupId) ? groupId : undefined
  pruneEmptyGroups()
  emitState()
}

function renameGroup(groupId: string, title: string): void {
  const group = groups.get(groupId)
  if (!group) return
  group.title = title.trim() || group.title
  emitState()
}

function disbandGroup(groupId: string): void {
  if (!groups.has(groupId)) return
  for (const tab of tabs.values()) {
    if (tab.groupId === groupId) tab.groupId = undefined
  }
  groups.delete(groupId)
  emitState()
}

// Intercept app shortcuts on ANY web contents — the page's WebContentsView and the
// chrome renderer alike — so they fire even while a web page holds focus (the
// keyboard-first requirement). UI-only shortcuts are forwarded to the renderer;
// tab/navigation shortcuts execute here in main.
function registerShortcuts(contents: Electron.WebContents): void {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const mod = process.platform === 'darwin' ? input.meta : input.control
    if (!mod || input.alt) return

    const key = input.key.toLowerCase()
    const forward = (action: string): void => {
      event.preventDefault()
      mainWindow?.webContents.send('app:shortcut', action)
    }
    const tab = activeTab()

    if (key === 't' && !input.shift) return forward('palette')
    if (key === 'l') return forward('focus-omnibox')
    if (key === 'b') return forward('toggle-sidebar')
    if (key === 'f') return forward('find')
    if (key === 'y') return forward('history')

    if (key === '=' || key === '+') {
      event.preventDefault()
      const c = tab?.view?.webContents
      if (c) c.setZoomFactor(Math.min(3, c.getZoomFactor() + 0.1))
      return
    }
    if (key === '-') {
      event.preventDefault()
      const c = tab?.view?.webContents
      if (c) c.setZoomFactor(Math.max(0.3, c.getZoomFactor() - 0.1))
      return
    }
    if (key === '0') {
      event.preventDefault()
      tab?.view?.webContents.setZoomFactor(1)
      return
    }

    if (key === 'w') {
      event.preventDefault()
      if (activeTabId) closeTab(activeTabId)
      return
    }
    if (key === 'r') {
      event.preventDefault()
      tab?.view?.webContents.reload()
      return
    }
    if (key === '[') {
      event.preventDefault()
      const nav = tab?.view?.webContents.navigationHistory
      if (nav?.canGoBack()) nav.goBack()
      return
    }
    if (key === ']') {
      event.preventDefault()
      const nav = tab?.view?.webContents.navigationHistory
      if (nav?.canGoForward()) nav.goForward()
      return
    }
    if (/^[1-9]$/.test(key)) {
      event.preventDefault()
      const ids = [...tabs.keys()]
      const target = ids[Number(key) - 1]
      if (target) attachActiveView(target)
      return
    }
  })
}

function togglePin(tabId: string): void {
  const tab = tabs.get(tabId)
  if (!tab || tab.isStart) return // the new-tab page isn't a meaningful thing to pin
  tab.pinned = !tab.pinned
  emitState()
}

// ── History ────────────────────────────────────────────────
type HistoryEntry = { id: string; url: string; title: string; ts: number }
const HISTORY_LIMIT = 2000

function historyPath(): string {
  return join(app.getPath('userData'), 'history.json')
}

async function readHistory(): Promise<HistoryEntry[]> {
  try {
    return JSON.parse(await readFile(historyPath(), 'utf8')) as HistoryEntry[]
  } catch {
    return []
  }
}

async function writeHistory(items: HistoryEntry[]): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
  await writeFile(historyPath(), JSON.stringify(items.slice(-HISTORY_LIMIT), null, 2))
}

async function recordHistory(tab: BrowserTab): Promise<void> {
  if (tab.isStart) return
  const url = tab.url
  if (!url || !/^https?:\/\//i.test(url)) return
  const items = await readHistory()
  const last = items[items.length - 1]
  // Collapse consecutive visits to the same URL; just refresh the title/time.
  if (last && last.url === url) {
    last.title = tab.title || last.title
    last.ts = Date.now()
  } else {
    items.push({ id: createId('his'), url, title: tab.title || url, ts: Date.now() })
  }
  await writeHistory(items)
}

// ── Downloads ──────────────────────────────────────────────
type DownloadRecord = {
  id: string
  filename: string
  url: string
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted'
  receivedBytes: number
  totalBytes: number
  savePath: string
  paused: boolean
}
const downloads = new Map<string, DownloadRecord>()

function downloadsList(): DownloadRecord[] {
  return [...downloads.values()]
}

function emitDownloads(): void {
  mainWindow?.webContents.send('app:downloads', downloadsList())
}

function registerDownloads(): void {
  session.defaultSession.on('will-download', (_event, item) => {
    // Auto-save to ~/Downloads (Dia-style) instead of prompting a save dialog.
    item.setSavePath(join(app.getPath('downloads'), item.getFilename()))
    const id = createId('dl')
    const record: DownloadRecord = {
      id,
      filename: item.getFilename(),
      url: item.getURL(),
      state: 'progressing',
      receivedBytes: item.getReceivedBytes(),
      totalBytes: item.getTotalBytes(),
      savePath: '',
      paused: false
    }
    downloads.set(id, record)
    mainWindow?.webContents.send('app:download-started', { id, filename: record.filename })
    emitDownloads()

    item.on('updated', (_e, state) => {
      record.receivedBytes = item.getReceivedBytes()
      record.totalBytes = item.getTotalBytes()
      record.paused = item.isPaused()
      record.state = state === 'interrupted' ? 'interrupted' : 'progressing'
      emitDownloads()
    })

    item.once('done', (_e, state) => {
      record.state =
        state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'interrupted'
      record.savePath = item.getSavePath()
      record.receivedBytes = item.getReceivedBytes()
      emitDownloads()
    })
  })
}

// ── Chrome extensions ──────────────────────────────────────
// Electron only supports UNPACKED extensions (no .crx / Web Store one-click), and
// Manifest V3 support is partial. We load folders the user picks into the default
// session (which every WebContentsView tab shares) and persist them across launches.
type LoadedExtension = { id: string; name: string; version: string; path: string }
const loadedExtensions = new Map<string, LoadedExtension>() // keyed by folder path

function extensionsStorePath(): string {
  return join(app.getPath('userData'), 'extensions.json')
}

async function readExtensionPaths(): Promise<string[]> {
  try {
    return JSON.parse(await readFile(extensionsStorePath(), 'utf8')) as string[]
  } catch {
    return []
  }
}

async function writeExtensionPaths(paths: string[]): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
  await writeFile(extensionsStorePath(), JSON.stringify(paths, null, 2))
}

// List every extension currently loaded in the session — this includes both
// Chrome Web Store installs and unpacked folders — so the manager reflects reality.
function extensionList(): LoadedExtension[] {
  return session.defaultSession.extensions.getAllExtensions().map((ext) => ({
    id: ext.id,
    name: ext.name || 'Unnamed extension',
    version: ext.manifest?.version || '',
    path: ext.path
  }))
}

async function loadExtensionFromPath(path: string): Promise<LoadedExtension | null> {
  try {
    const ext = await session.defaultSession.extensions.loadExtension(path, { allowFileAccess: true })
    const info: LoadedExtension = {
      id: ext.id,
      name: ext.name || 'Unnamed extension',
      version: ext.version || '',
      path
    }
    loadedExtensions.set(path, info)
    return info
  } catch (error) {
    console.error('Failed to load extension:', path, error)
    return null
  }
}

async function restoreExtensions(): Promise<void> {
  for (const path of await readExtensionPaths()) {
    await loadExtensionFromPath(path)
  }
  emitState()
}

function createMainWindow(): void {
  // Force dark appearance so the window vibrancy renders as dark frosted glass.
  nativeTheme.themeSource = 'dark'

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 980,
    minHeight: 640,
    // Liquid Glass: the OS blurs the desktop behind our translucent chrome
    // (like Safari 26 on macOS Tahoe). The renderer paints only frosted panels.
    backgroundColor: '#00000000',
    vibrancy: 'under-window',
    visualEffectState: 'active',
    frame: false,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      nodeIntegration: false,
      contextIsolation: true
    }
  })

  registerShortcuts(mainWindow.webContents)

  mainWindow.on('resize', applyLayout)
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  mainWindow.webContents.once('did-finish-load', () => {
    createTab(START_URL, true)
  })
}

app.whenReady().then(async () => {
  // Enable Chrome Web Store: intercepts chromewebstore.google.com so "Add to
  // Chrome" installs into our session, auto-loads installed extensions on startup,
  // and keeps them updated. Also permits unpacked extensions we load ourselves.
  try {
    await installChromeWebStore({
      session: session.defaultSession,
      loadExtensions: true,
      allowUnpackedExtensions: true
    })
  } catch (error) {
    console.error('Chrome Web Store support unavailable:', error)
  }

  ipcMain.handle('browser:get-state', () => publicState())
  ipcMain.handle('browser:create-tab', (_event, url?: string) => createTab(url || START_URL, true).id)
  ipcMain.handle('browser:activate-tab', (_event, tabId: string) => {
    if (tabs.has(tabId)) attachActiveView(tabId)
  })
  ipcMain.handle('browser:close-tab', (_event, tabId: string) => closeTab(tabId))
  ipcMain.handle('browser:navigate', (_event, input: string, tabId?: string) => {
    const tab = tabId ? tabs.get(tabId) : activeTab()
    if (!tab) return
    tab.isStart = false // leaving the home page
    tab.discarded = false
    if (!tab.view) tab.view = buildView(tab) // navigating a discarded tab — bring it back
    tab.view.webContents.loadURL(normalizeDestination(input))
  })
  ipcMain.handle('browser:go-back', () => {
    const nav = activeTab()?.view?.webContents.navigationHistory
    if (nav?.canGoBack()) nav.goBack()
  })
  ipcMain.handle('browser:go-forward', () => {
    const nav = activeTab()?.view?.webContents.navigationHistory
    if (nav?.canGoForward()) nav.goForward()
  })
  ipcMain.handle('browser:reload', () => activeTab()?.view?.webContents.reload())
  ipcMain.handle('browser:set-layout', (_event, nextLayout: Layout) => {
    layout = nextLayout
    applyLayout()
  })
  // The native web view renders above the renderer DOM, so a centered overlay
  // (command palette) would be occluded. Hide the active view while it's open.
  ipcMain.handle('browser:set-content-visible', (_event, visible: boolean) => {
    activeTab()?.view?.setVisible(visible)
  })

  // Find in page (⌘F)
  ipcMain.handle('browser:find', (_event, text: string, forward = true, findNext = false) => {
    const tab = activeTab()
    if (!tab || !tab.view || !text) return
    tab.view.webContents.findInPage(text, { forward, findNext })
  })
  ipcMain.handle('browser:stop-find', () => {
    activeTab()?.view?.webContents.stopFindInPage('clearSelection')
  })

  // Zoom (⌘+ / ⌘- / ⌘0)
  ipcMain.handle('browser:zoom', (_event, direction: 'in' | 'out' | 'reset') => {
    const contents = activeTab()?.view?.webContents
    if (!contents) return
    if (direction === 'reset') contents.setZoomFactor(1)
    else {
      const next = contents.getZoomFactor() + (direction === 'in' ? 0.1 : -0.1)
      contents.setZoomFactor(Math.min(3, Math.max(0.3, next)))
    }
  })

  // Downloads
  ipcMain.handle('downloads:list', () => downloadsList())
  ipcMain.handle('downloads:open', (_event, id: string) => {
    const d = downloads.get(id)
    if (d?.savePath) shell.openPath(d.savePath)
  })
  ipcMain.handle('downloads:show', (_event, id: string) => {
    const d = downloads.get(id)
    if (d?.savePath) shell.showItemInFolder(d.savePath)
  })
  ipcMain.handle('downloads:clear', () => {
    for (const [id, d] of downloads) {
      if (d.state !== 'progressing') downloads.delete(id)
    }
    return downloadsList()
  })

  // Chrome extensions (unpacked folders only)
  ipcMain.handle('extensions:list', () => extensionList())
  ipcMain.handle('extensions:add', async () => {
    if (!mainWindow) return extensionList()
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Load unpacked extension',
      message: 'Choose an unpacked extension folder (one containing manifest.json)',
      buttonLabel: 'Load extension',
      properties: ['openDirectory']
    })
    const path = result.filePaths[0]
    if (result.canceled || !path) return extensionList()
    const info = await loadExtensionFromPath(path)
    if (info) {
      const paths = await readExtensionPaths()
      if (!paths.includes(path)) await writeExtensionPaths([...paths, path])
    } else {
      // Don't fail silently — tell the user why the folder didn't load.
      dialog.showErrorBox(
        'Couldn’t load extension',
        'That folder isn’t a loadable unpacked extension. Make sure it contains a valid manifest.json (Manifest V2 or V3).'
      )
    }
    return extensionList()
  })
  ipcMain.handle('extensions:remove', async (_event, id: string) => {
    // Web Store installs get uninstalled from disk; unpacked folders just unload.
    try {
      await uninstallExtension(id)
    } catch {
      try {
        session.defaultSession.extensions.removeExtension(id)
      } catch {
        // Already gone.
      }
    }
    const entry = [...loadedExtensions.entries()].find(([, info]) => info.id === id)
    if (entry) {
      loadedExtensions.delete(entry[0])
      await writeExtensionPaths((await readExtensionPaths()).filter((p) => p !== entry[0]))
    }
    return extensionList()
  })
  // Open the real Chrome Web Store in a tab — installChromeWebStore() makes the
  // page's "Add to Chrome" button actually install into our session.
  ipcMain.handle('extensions:open-store', () => {
    createTab('https://chromewebstore.google.com/', true)
  })

  // Pinned tabs
  ipcMain.handle('browser:toggle-pin', (_event, tabId: string) => togglePin(tabId))

  // History
  ipcMain.handle('history:list', async () => (await readHistory()).slice(-400).reverse())
  ipcMain.handle('history:search', async (_event, query: string) => {
    const q = query.trim().toLowerCase()
    const items = await readHistory()
    const matched = q
      ? items.filter((item) => `${item.title} ${item.url}`.toLowerCase().includes(q))
      : items
    return matched.slice(-400).reverse()
  })
  ipcMain.handle('history:clear', async () => {
    await writeHistory([])
    return []
  })

  ipcMain.handle('browser:create-group', (_event, tabId?: string) => createGroup(tabId).id)
  ipcMain.handle('browser:set-tab-group', (_event, tabId: string, groupId: string | null) =>
    setTabGroup(tabId, groupId)
  )
  ipcMain.handle('browser:rename-group', (_event, groupId: string, title: string) =>
    renameGroup(groupId, title)
  )
  ipcMain.handle('browser:disband-group', (_event, groupId: string) => disbandGroup(groupId))

  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:maximize-toggle', () => {
    if (!mainWindow) return
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
  })
  ipcMain.handle('window:close', () => mainWindow?.close())

  void restoreExtensions()
  registerDownloads()
  createMainWindow()

  // Reclaim RAM from long-idle background tabs (Chrome-style Memory Saver).
  setInterval(reapInactiveTabs, Math.min(60 * 1000, DISCARD_AFTER_MS))

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
