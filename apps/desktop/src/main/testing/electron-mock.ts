/**
 * In-memory stand-in for the `electron` module in Main-process unit tests. Use it with
 * `vi.mock('electron', () => import('<relative path>/testing/electron-mock.js'))`, then drive IPC
 * handlers through {@link invokeIpc}. Test-only: never imported by the app.
 *
 * @module
 */
import { vi } from 'vitest';

/** Any IPC handler or listener. */
export type AnyHandler = (...args: any[]) => unknown;

/** Adds a listener that runs after those already added for the event. */
function addListener(listeners: Map<string, AnyHandler>, event: string, listener: AnyHandler): void {
  const earlier = listeners.get(event);
  listeners.set(
    event,
    earlier
      ? (...args) => {
          earlier(...args);
          listener(...args);
        }
      : listener,
  );
}

function anyMock() {
  return vi.fn<(...args: any[]) => any>();
}

/** Handlers registered with `ipcMain.handle`, by channel. */
export const ipcHandlers = new Map<string, AnyHandler>();
/** Listeners registered with `ipcMain.on`, by channel. */
export const ipcListeners = new Map<string, AnyHandler>();

/** Mock of `electron.ipcMain` that records registrations. */
export const ipcMain = {
  handle: vi.fn((channel: string, handler: AnyHandler) => {
    ipcHandlers.set(channel, handler);
  }),
  on: vi.fn((channel: string, listener: AnyHandler) => {
    ipcListeners.set(channel, listener);
  }),
};

/** Mock of `electron.clipboard`. */
export const clipboard = {
  writeText: vi.fn(async () => {}),
  readText: vi.fn(async () => ''),
  read: vi.fn<() => Promise<ClipboardItem[]>>(async () => []),
  write: vi.fn<(data: ClipboardItem[]) => Promise<void>>(async () => {}),
};
/** Stand-in for `electron.ClipboardItem`. */
export class ClipboardItem {
  /** Mocked `types`. */
  types: string[];
  /** @param data - Content by MIME type. */
  constructor(readonly data: Record<string, Blob>) {
    this.types = Object.keys(data);
  }
  /**
   * Returns one entry.
   *
   * @param type - MIME type.
   * @returns Its content.
   */
  async getType(type: string): Promise<Blob> {
    return this.data[type];
  }
}
/** Mock of `electron.dialog`. */
export const dialog = {
  showOpenDialog: anyMock(),
  showSaveDialog: anyMock(),
  showErrorBox: anyMock(),
  showMessageBox: anyMock(),
};
/** Mock of `electron.shell`. */
export const shell = { openExternal: anyMock(), openPath: anyMock() };
/** Mock of `electron.app` (unpackaged). */
export const app = {
  quit: anyMock(),
  exit: anyMock(),
  isPackaged: false,
  getVersion: vi.fn(() => '0.0.0-test'),
  getAppPath: vi.fn(() => '/nonexistent-app'),
  getPath: anyMock(),
  on: anyMock(),
  whenReady: vi.fn(async () => {}),
  requestSingleInstanceLock: vi.fn(() => true),
  releaseSingleInstanceLock: anyMock(),
};
/** Mock of `electron.protocol`. */
export const protocol = { registerSchemesAsPrivileged: anyMock() };
/** Mock of `electron.session`. */
export const session = {
  defaultSession: { setPermissionRequestHandler: anyMock(), setPermissionCheckHandler: anyMock() },
};
/** Mock of `electron.screen`; the cursor sits at (150, 130). */
export const screen = { getCursorScreenPoint: vi.fn(() => ({ x: 150, y: 130 })) };
/** Mock of `electron.Menu`; `buildFromTemplate` returns `{ template }`. */
export const Menu = { buildFromTemplate: vi.fn((template: unknown[]) => ({ template })) };
/** Mock of `electron.nativeImage`; no icon file is ever found. */
export const nativeImage = {
  createFromPath: vi.fn(() => ({ isEmpty: () => true })),
  createFromDataURL: vi.fn(() => ({ resize: () => ({}) })),
};
/** Mock of `electron.net`. */
export const net = { fetch: anyMock() };

/** Mock of `electron.Tray` that keeps the last context menu. */
export class Tray {
  /** Last menu passed to `setContextMenu`. */
  menu: unknown = null;
  /** Mocked `setToolTip`. */
  setToolTip = anyMock();
  /** Mocked `on`. */
  on = anyMock();
  /** Mocked `destroy`. */
  destroy = anyMock();
  /**
   * Records the menu.
   *
   * @param menu - The built menu.
   */
  setContextMenu(menu: unknown): void {
    this.menu = menu;
  }
}

/** Mock of `electron.BrowserWindow` that records every window it creates. */
export class BrowserWindow {
  /** Windows created since the last {@link resetElectronMock}. */
  static created: BrowserWindow[] = [];
  /** Mocked `loadURL`, shared by every window so a test can set its result up front. */
  static loadURL = anyMock();
  /** Whether `close` was called. */
  closed = false;
  /** Window listeners added with `on`. */
  listeners = new Map<string, AnyHandler>();
  /** Records a window listener. */
  on = (event: string, listener: AnyHandler) => addListener(this.listeners, event, listener);
  /** Mocked `setTitle`. */
  setTitle = anyMock();
  /** Mocked `removeMenu`. */
  removeMenu = anyMock();
  /** Mocked `loadFile`. */
  loadFile = anyMock();
  /** Delegates to the shared {@link BrowserWindow.loadURL} mock. */
  loadURL = (url: string) => BrowserWindow.loadURL(url);
  /** Mocked `webContents`; `listeners` holds the handlers added with `on`. */
  webContents = {
    listeners: new Map<string, AnyHandler>(),
    on: (event: string, listener: AnyHandler) => addListener(this.webContents.listeners, event, listener),
    setWindowOpenHandler: anyMock(),
    getURL: vi.fn(() => ''),
    executeJavaScript: anyMock(),
  };
  /** @param options - Options the window was created with. */
  constructor(readonly options: { webPreferences?: Record<string, unknown> } = {}) {
    BrowserWindow.created.push(this);
  }
  /** Marks the window closed. */
  close(): void {
    this.closed = true;
  }
  /** Whether the window was closed. */
  isDestroyed(): boolean {
    return this.closed;
  }
}

/**
 * Calls the handler registered for `channel`, as `ipcRenderer.invoke` would.
 *
 * @param channel - IPC channel.
 * @param args - Arguments after the IPC event.
 * @returns The handler's result.
 */
export async function invokeIpc<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  const handler = ipcHandlers.get(channel);
  if (!handler) throw new Error(`No IPC handler registered for ${channel}`);
  return (await handler({}, ...args)) as T;
}

/** Forgets every registered handler and clears every mock's calls. */
export function resetElectronMock(): void {
  ipcHandlers.clear();
  ipcListeners.clear();
  BrowserWindow.created = [];
  vi.clearAllMocks();
}
