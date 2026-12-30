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
const realPlatform = process.platform;

function setPlatform(value: string): void {
  Object.defineProperty(process, 'platform', { value });
}

function manager(repo = OFFICIAL_REPO): DesktopUpdateManager {
  const base = `https://github.com/${repo}/releases/download/v9.9.9`;
  const fetcher = async (url: string) => {
    if (url.endsWith('/releases/latest')) {
      return new Response(
        JSON.stringify({
          tag_name: 'v9.9.9',
          assets: [
            { name: ASSET, browser_download_url: `${base}/${ASSET}`, size: INSTALLER.length },
            { name: 'SHA256SUMS.txt', browser_download_url: `${base}/SHA256SUMS.txt`, size: 1 },
          ],
        }),
        { status: releaseStatus },
      );
    }
    return checksum === null ? new Response('', { status: 503 }) : new Response(checksum);
  };
  return new DesktopUpdateManager(dir, fetcher as never, () => repo, (state) => states.push(state));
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
  net.fetch.mockImplementation(async () => new Response(INSTALLER));
  spawnResult('spawn');
});

afterEach(() => {
  setPlatform(realPlatform);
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

describe('DesktopUpdateManager install', () => {
  it('starts the installer and then quits', async () => {
    const updater = await readyManager();
    app.hasSingleInstanceLock.mockReturnValueOnce(true);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    expect(await updater.installAndRestart()).toEqual({ ok: true });
    expect(app.releaseSingleInstanceLock.mock.invocationCallOrder[0]).toBeLessThan(
      spawn.mock.invocationCallOrder[0],
    );
    vi.runAllTimers();
    expect(app.quit).toHaveBeenCalled();
  });

  it('keeps running when the installer cannot start', async () => {
    const updater = await readyManager();
    spawnResult('error', new Error('spawn EACCES'));
    app.hasSingleInstanceLock.mockReturnValueOnce(true);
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
