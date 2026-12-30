import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '@poetoolkit/core';
import { app, dialog, net, resetElectronMock } from './testing/electron-mock.js';
import { DesktopUpdateManager } from './updater.js';

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('electron', () => import('./testing/electron-mock.js'));
vi.mock('node:child_process', () => ({ spawn }));

const ASSET = 'PoEToolkit-9.9.9-linux-x64.AppImage';
const INSTALLER = Buffer.from('installer bytes');
const SHA = crypto.createHash('sha256').update(INSTALLER).digest('hex');
const OFFICIAL_REPO = 'edwardyliu/poetoolkit';

let dir: string;
let states: UpdateState[];
let checksum: string | null;
let releaseStatus: number;
let appImage: string;
const realPlatform = process.platform;

function setPlatform(value: string): void {
  Object.defineProperty(process, 'platform', { value });
}

function manager(repo: string | (() => string) = OFFICIAL_REPO): DesktopUpdateManager {
  const getRepo = typeof repo === 'string' ? () => repo : repo;
  const fetcher = async (url: string) => {
    const base = `https://github.com/${getRepo()}/releases/download/v9.9.9`;
    if (url.endsWith('/releases/latest')) {
      return new Response(
        JSON.stringify({
          tag_name: 'v9.9.9',
          assets: [
            { name: ASSET, browser_download_url: `${base}/${ASSET}`, size: INSTALLER.length },
            { name: 'PoEToolkit-Setup-9.9.9-x64.exe', browser_download_url: `${base}/setup.exe`, size: 1 },
            { name: 'SHA256SUMS.txt', browser_download_url: `${base}/SHA256SUMS.txt`, size: 1 },
          ],
        }),
        { status: releaseStatus },
      );
    }
    return checksum === null ? new Response('', { status: 503 }) : new Response(checksum);
  };
  return new DesktopUpdateManager(dir, fetcher as never, getRepo, (state) => states.push(state));
}

/** A download whose body is delivered only when `finish` is called. */
function pendingDownload(body: Buffer): () => void {
  let finish = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      finish = () => {
        controller.enqueue(new Uint8Array(body));
        controller.close();
      };
    },
  });
  net.fetch.mockResolvedValue(new Response(stream));
  return () => finish();
}

function spawnResult(event: 'spawn' | 'error', arg?: Error): void {
  spawn.mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
    setImmediate(() => child.emit(event, arg));
    return child;
  });
}

async function readyManager(repo?: string): Promise<DesktopUpdateManager> {
  const updater = manager(repo);
  await updater.checkForUpdates();
  expect((await updater.downloadUpdate()).status).toBe('ready-to-install');
  return updater;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-updater-'));
  states = [];
  checksum = `${SHA}  ${ASSET}\n`;
  releaseStatus = 200;
  setPlatform('linux');
  appImage = path.join(dir, 'PoEToolkit.AppImage');
  fs.writeFileSync(appImage, 'old version');
  vi.stubEnv('APPIMAGE', appImage);
  vi.stubEnv('APPDIR', path.dirname(process.execPath));
  net.fetch.mockImplementation(async () => new Response(INSTALLER));
  spawnResult('spawn');
});

afterEach(() => {
  setPlatform(realPlatform);
  vi.unstubAllEnvs();
  vi.useRealTimers();
  resetElectronMock();
  spawn.mockReset();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('DesktopUpdateManager download', () => {
  it('accepts an installer that matches the published checksum', async () => {
    const updater = await readyManager();
    expect(fs.readFileSync(updater.getState().downloadedPath!)).toEqual(INSTALLER);
  });

  it.each([
    ['cannot be fetched', null],
    ['does not list the installer', `${SHA}  other-file.exe\n`],
  ])('refuses to download when the checksum file %s', async (_name, sums) => {
    checksum = sums;
    const updater = manager();
    expect((await updater.checkForUpdates()).status).toBe('update-available');
    const state = await updater.downloadUpdate();
    expect(state.status).toBe('error');
    expect(state.error).toContain('cannot be verified');
    expect(net.fetch).not.toHaveBeenCalled();
  });

  it('discards an installer that does not match the checksum', async () => {
    net.fetch.mockResolvedValue(new Response('tampered'));
    const updater = manager();
    await updater.checkForUpdates();
    expect((await updater.downloadUpdate()).error).toContain('integrity check');
    expect(fs.readdirSync(path.join(dir, 'updates'))).toEqual([]);
  });

  it('keeps the checksum when a check runs during a download', async () => {
    const finish = pendingDownload(Buffer.from('tampered'));
    const updater = manager();
    await updater.checkForUpdates();
    const download = updater.downloadUpdate();
    releaseStatus = 403;
    expect((await updater.checkForUpdates()).status).toBe('downloading');
    finish();
    expect((await download).error).toContain('integrity check');
  });

  it('drops a check that was already running when the download started', async () => {
    const updater = manager();
    await updater.checkForUpdates();
    const finish = pendingDownload(INSTALLER);
    releaseStatus = 403;
    const check = updater.checkForUpdates();
    const download = updater.downloadUpdate();
    expect((await check).status).toBe('downloading');
    finish();
    expect((await download).status).toBe('ready-to-install');
  });

  it('shares one download between concurrent calls', async () => {
    const updater = manager();
    await updater.checkForUpdates();
    const [a, b] = await Promise.all([updater.downloadUpdate(), updater.downloadUpdate()]);
    expect(a).toBe(b);
    expect(net.fetch).toHaveBeenCalledTimes(1);
  });

  it('reports a file that cannot be written as an error state', async () => {
    fs.mkdirSync(path.join(dir, 'updates', `${ASSET}.part`), { recursive: true });
    const updater = manager();
    await updater.checkForUpdates();
    expect((await updater.downloadUpdate()).status).toBe('error');
  });

  it('removes installers left by earlier updates', async () => {
    const updates = path.join(dir, 'updates');
    fs.mkdirSync(updates);
    fs.writeFileSync(path.join(updates, 'PoEToolkit-9.9.8-linux-x64.AppImage'), 'older');
    fs.writeFileSync(path.join(updates, 'PoEToolkit-9.9.8-linux-x64.AppImage.part'), 'older');
    await readyManager();
    expect(fs.readdirSync(updates)).toEqual([ASSET]);
  });

  it.each([
    ['the Windows portable exe', () => {
      setPlatform('win32');
      vi.stubEnv('PORTABLE_EXECUTABLE_FILE', 'C:\\PoEToolkit-Portable.exe');
    }],
    ['the Linux tar.gz', () => vi.stubEnv('APPIMAGE', undefined)],
    ['an app started from another AppImage', () => vi.stubEnv('APPDIR', '/tmp/.mount_other')],
  ])('sends %s to the release page', async (_name, setup) => {
    setup();
    const updater = manager();
    const state = await updater.checkForUpdates();
    expect(state).toMatchObject({ status: 'update-available', latestVersion: '9.9.9' });
    expect(state.assetUrl).toBeUndefined();
    await updater.downloadUpdate();
    expect(net.fetch).not.toHaveBeenCalled();
  });

  it('stops a download that stalls', async () => {
    const updater = manager();
    await updater.checkForUpdates();
    vi.useFakeTimers();
    net.fetch.mockImplementation(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(init.signal.reason));
        }),
    );
    const download = updater.downloadUpdate();
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await download).error).toContain('stalled');
  });
});

describe('DesktopUpdateManager check after a download', () => {
  it.each([
    ['finds the same release', () => {}],
    ['cannot read the checksum file', () => (checksum = null)],
    ['fails', () => (releaseStatus = 403)],
  ])('keeps the ready installer when the check %s', async (_name, setup) => {
    const updater = await readyManager();
    setup();
    expect((await updater.checkForUpdates()).status).toBe('ready-to-install');
    expect((await updater.installAndRestart()).ok).toBe(true);
  });

  it('drops the ready installer when the release now has another file', async () => {
    const updater = await readyManager();
    checksum = `${'0'.repeat(64)}  ${ASSET}\n`;
    expect((await updater.checkForUpdates()).status).toBe('update-available');
    expect((await updater.installAndRestart()).ok).toBe(false);
  });

  it('drops the ready installer when another repository is chosen', async () => {
    let repo = 'someone/fork';
    const updater = manager(() => repo);
    await updater.checkForUpdates();
    await updater.downloadUpdate();
    repo = OFFICIAL_REPO;
    expect((await updater.checkForUpdates()).status).toBe('update-available');
  });
});

describe('DesktopUpdateManager install', () => {
  it('starts the installer and then quits', async () => {
    const updater = await readyManager();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    expect(await updater.installAndRestart()).toEqual({ ok: true });
    expect(app.releaseSingleInstanceLock.mock.invocationCallOrder[0]).toBeLessThan(
      spawn.mock.invocationCallOrder[0],
    );
    vi.runAllTimers();
    expect(app.quit).toHaveBeenCalled();
  });

  it('replaces the running AppImage and starts it from the same place', async () => {
    const updater = await readyManager();
    expect((await updater.installAndRestart()).ok).toBe(true);
    expect(fs.readFileSync(appImage)).toEqual(INSTALLER);
    expect(spawn).toHaveBeenCalledWith(appImage, [], expect.anything());
    expect(fs.existsSync(`${appImage}.update`)).toBe(false);
  });

  it('keeps the old AppImage when its folder cannot be written', async () => {
    const updater = await readyManager();
    fs.mkdirSync(`${appImage}.update`);
    const result = await updater.installAndRestart();
    expect(result.error).toContain('release page');
    expect(fs.readFileSync(appImage, 'utf8')).toBe('old version');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('starts one installer when install is requested twice', async () => {
    const updater = await readyManager();
    const results = await Promise.all([updater.installAndRestart(), updater.installAndRestart()]);
    expect(results).toEqual([{ ok: true }, { ok: true }]);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('never installs an asset under the name of another repository', async () => {
    let repo = 'someone/fork';
    const updater = manager(() => repo);
    await updater.checkForUpdates();
    repo = OFFICIAL_REPO;
    const check = updater.checkForUpdates();
    await updater.downloadUpdate();
    await check;
    expect((await updater.installAndRestart()).ok).toBe(false);
    expect(net.fetch).not.toHaveBeenCalled();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('keeps running when the installer cannot start', async () => {
    const updater = await readyManager();
    spawnResult('error', new Error('spawn EACCES'));
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    expect(await updater.installAndRestart()).toEqual({ ok: false, error: 'spawn EACCES' });
    vi.runAllTimers();
    expect(app.quit).not.toHaveBeenCalled();
    expect(app.requestSingleInstanceLock).toHaveBeenCalled();
  });

  it('refuses an installer that changed after it was verified', async () => {
    const updater = await readyManager();
    fs.writeFileSync(updater.getState().downloadedPath!, 'swapped');
    expect((await updater.installAndRestart()).ok).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
    expect(updater.getState().status).toBe('error');
  });

  it('asks before installing from another repository', async () => {
    const updater = await readyManager('someone/fork');
    dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
    expect((await updater.installAndRestart()).ok).toBe(false);
    expect(spawn).not.toHaveBeenCalled();

    dialog.showMessageBox.mockResolvedValueOnce({ response: 1 });
    expect((await updater.installAndRestart()).ok).toBe(true);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(2);
  });
});
