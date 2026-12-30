import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { app, dialog, net, shell } from 'electron';
import {
  GitHubReleaseUpdater,
  POETOOLKIT_GITHUB_REPO,
  POETOOLKIT_VERSION,
  type FetchLike,
  type UpdateState,
} from '@poetoolkit/core';
import { acquireSingleInstanceLock, releaseSingleInstanceLock } from './single-instance.js';

/** Aborts a download that receives no data for this long. */
const DOWNLOAD_STALL_TIMEOUT_MS = 30_000;
const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024;

function resolveCurrentVersion(): string {
  return app.isPackaged ? app.getVersion() : POETOOLKIT_VERSION;
}

async function sha256File(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Path of the AppImage this process runs from. `APPIMAGE` alone may be inherited from another program. */
function runningAppImage(): string | null {
  const { APPIMAGE, APPDIR } = process.env;
  if (process.platform !== 'linux' || !APPIMAGE || !APPDIR) return null;
  return process.execPath.startsWith(`${path.resolve(APPDIR)}${path.sep}`) ? path.resolve(APPIMAGE) : null;
}

/** Whether this copy can be updated in place. The Windows portable exe and the Linux tar.gz cannot. */
function canUpdateInPlace(): boolean {
  if (process.platform === 'win32') return !process.env.PORTABLE_EXECUTABLE_FILE;
  return process.platform !== 'linux' || runningAppImage() !== null;
}

/** Starts a detached program and rejects if the OS cannot start it. */
async function launchDetached(filePath: string, args: string[]): Promise<void> {
  const child = spawn(filePath, args, { detached: true, stdio: 'ignore', windowsHide: false });
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  child.unref();
}

/**
 * Manages automated GitHub Release checks, SHA-256 verified binary downloads,
 * and seamless installer launch & application restart for poetoolkit.
 */
export class DesktopUpdateManager {
  private readonly releaseClient: GitHubReleaseUpdater;
  private state: UpdateState;
  private activeDownload: Promise<UpdateState> | null = null;
  private activeInstall: Promise<{ ok: boolean; error?: string }> | null = null;
  /** The installer that passed verification, the repository it came from and the state shown for it. */
  private verifiedInstaller: { path: string; sha256: string; repo: string; ready: UpdateState } | null = null;

  constructor(
    private readonly userDataDir: string,
    fetcher: FetchLike,
    private readonly getRepoSlug: () => string,
    private readonly onStateChange: (state: UpdateState) => void,
  ) {
    this.releaseClient = new GitHubReleaseUpdater(fetcher);
    this.state = {
      status: 'idle',
      currentVersion: resolveCurrentVersion(),
      githubRepo: getRepoSlug(),
    };
  }

  getState(): UpdateState {
    return this.state;
  }

  private setState(next: UpdateState): UpdateState {
    this.state = next;
    this.onStateChange(next);
    return next;
  }

  /**
   * Checks GitHub for a newer release. During a download this returns the download's state
   * unchanged, so a check can never replace the checksum the file is about to be compared with.
   * A verified installer stays ready unless the repository now offers something else.
   * A copy that cannot be updated in place gets no asset, so the UI offers the release page instead.
   */
  async checkForUpdates(): Promise<UpdateState> {
    if (this.activeDownload) return this.state;
    const githubRepo = this.getRepoSlug();
    // An asset found earlier must never be shown or installed under another repository's name.
    const previous = githubRepo === this.state.githubRepo ? this.state : { currentVersion: this.state.currentVersion };
    this.setState({
      ...previous,
      status: 'checking',
      githubRepo,
      error: undefined,
      detail: `Checking github.com/${githubRepo} for updates...`,
    });

    const result = await this.releaseClient.checkForUpdates({
      currentVersion: resolveCurrentVersion(),
      githubRepo,
      platform: process.platform,
      arch: process.arch,
    });
    if (this.activeDownload) return this.state;
    const installer = this.verifiedInstaller;
    if (
      installer?.repo === githubRepo &&
      fs.existsSync(installer.path) &&
      (result.status === 'error' ||
        (result.latestVersion === installer.ready.latestVersion &&
          (result.expectedSha256 ?? installer.sha256).toLowerCase() === installer.sha256))
    ) {
      return this.setState(installer.ready);
    }
    if (result.status === 'update-available' && !canUpdateInPlace()) {
      const { assetName: _name, assetUrl: _url, assetSizeBytes: _size, expectedSha256: _sha, ...manual } = result;
      return this.setState(manual);
    }
    return this.setState(result);
  }

  /** Downloads the available update and verifies its SHA-256. Concurrent calls share one download. */
  async downloadUpdate(): Promise<UpdateState> {
    this.activeDownload ??= this.runDownload().finally(() => {
      this.activeDownload = null;
    });
    return this.activeDownload;
  }

  private fail(error: string): UpdateState {
    return this.setState({ ...this.state, status: 'error', error });
  }

  private async runDownload(): Promise<UpdateState> {
    const { assetUrl, assetName, assetSizeBytes, githubRepo } = this.state;
    const expectedSha256 = this.state.expectedSha256?.toLowerCase();
    if (!assetUrl || !assetName) {
      return this.fail('No downloadable release asset found for this platform.');
    }
    if (!expectedSha256 || !/^[0-9a-f]{64}$/.test(expectedSha256)) {
      return this.fail(
        'This release has no readable checksum for your installer, so it cannot be verified. Check for updates again, or download it from the release page.',
      );
    }

    // Security hardening: enforce HTTPS downloads strictly from official GitHub release hosts
    try {
      const parsedUrl = new URL(assetUrl);
      const allowedHost =
        parsedUrl.hostname === 'github.com' ||
        parsedUrl.hostname.endsWith('.githubusercontent.com');
      if (parsedUrl.protocol !== 'https:' || !allowedHost) {
        return this.fail('Blocked update download from non-GitHub or insecure URL.');
      }
    } catch {
      return this.fail('Malformed update asset URL.');
    }

    const updatesDir = path.resolve(this.userDataDir, 'updates');
    const safeName = path.basename(assetName).replace(/[^A-Za-z0-9._-]/g, '_');
    const destPath = path.resolve(updatesDir, safeName);
    if (!destPath.startsWith(`${updatesDir}${path.sep}`)) {
      return this.fail('Blocked invalid release asset path.');
    }
    const tmpPath = `${destPath}.part`;

    this.verifiedInstaller = null;
    this.setState({
      ...this.state,
      status: 'downloading',
      downloadPercent: 0,
      downloadedPath: undefined,
      error: undefined,
      detail: `Downloading ${safeName}...`,
    });

    try {
      fs.mkdirSync(updatesDir, { recursive: true });
      this.removeOldInstallers(updatesDir);
      const actualSha = await this.downloadToFile(assetUrl, tmpPath, assetSizeBytes);
      if (actualSha !== expectedSha256) {
        throw new Error('Downloaded installer failed SHA-256 integrity check and was discarded.');
      }

      fs.renameSync(tmpPath, destPath);
      if (process.platform === 'linux' && safeName.toLowerCase().endsWith('.appimage')) {
        fs.chmodSync(destPath, 0o755);
      }

      const ready: UpdateState = {
        ...this.state,
        status: 'ready-to-install',
        downloadPercent: 100,
        downloadedPath: destPath,
        detail: `Verified ${safeName} — ready to install & restart.`,
      };
      this.verifiedInstaller = { path: destPath, sha256: actualSha, repo: githubRepo, ready };
      return this.setState(ready);
    } catch (err) {
      try {
        fs.rmSync(tmpPath, { force: true });
      } catch {
        // Ignore cleanup failure
      }
      return this.fail(err instanceof Error ? err.message : 'Update download failed.');
    }
  }

  /** Deletes installers and partial downloads left by earlier updates. */
  private removeOldInstallers(updatesDir: string): void {
    for (const name of fs.readdirSync(updatesDir)) {
      const file = path.join(updatesDir, name);
      if (file === runningAppImage()) continue;
      try {
        fs.unlinkSync(file);
      } catch {
        // Still in use; the next download tries again.
      }
    }
  }

  /** Streams `url` to `destPath`, reports progress, and returns the SHA-256 of the received bytes. */
  private async downloadToFile(url: string, destPath: string, sizeHint = 0): Promise<string> {
    const controller = new AbortController();
    const abortStalled = () => controller.abort(new Error('Update download stalled. Try again.'));
    let stallTimer = setTimeout(abortStalled, DOWNLOAD_STALL_TIMEOUT_MS);

    try {
      const response = await net.fetch(url, {
        redirect: 'follow',
        headers: { 'User-Agent': `poetoolkit/${resolveCurrentVersion()}` },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        throw new Error(`Download failed with HTTP ${response.status}.`);
      }

      const totalBytes = Number(response.headers.get('content-length')) || sizeHint;
      const hash = crypto.createHash('sha256');
      const reader = response.body.getReader();
      const file = await fs.promises.open(destPath, 'w');
      let downloadedBytes = 0;
      let lastReportedPct = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          clearTimeout(stallTimer);
          stallTimer = setTimeout(abortStalled, DOWNLOAD_STALL_TIMEOUT_MS);

          downloadedBytes += value.byteLength;
          if (downloadedBytes > MAX_INSTALLER_BYTES) {
            throw new Error('Update download is larger than any PoEToolkit installer and was stopped.');
          }
          hash.update(value);
          await file.writeFile(value);

          const pct = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
          if (pct !== lastReportedPct && pct % 5 === 0) {
            lastReportedPct = pct;
            this.setState({ ...this.state, status: 'downloading', downloadPercent: pct });
          }
        }
      } catch (err) {
        await reader.cancel().catch(() => undefined);
        throw err;
      } finally {
        await file.close();
      }
      return hash.digest('hex');
    } finally {
      clearTimeout(stallTimer);
    }
  }

  /** Asks before running an installer from a repository other than the official one. */
  private async confirmInstallSource(repo: string): Promise<boolean> {
    if (repo.toLowerCase() === POETOOLKIT_GITHUB_REPO.toLowerCase()) return true;
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title: 'PoEToolkit',
      message: `Install an update from ${repo}?`,
      detail: `This is not the official PoEToolkit repository (${POETOOLKIT_GITHUB_REPO}). The installer runs with full access to your account. Continue only if you trust its owner.`,
      buttons: ['Cancel', 'Install'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    return response === 1;
  }

  /**
   * Launches the downloaded release installer/binary detached and quits the current instance
   * so the updated version seamlessly replaces and restarts poetoolkit. Concurrent calls share one install.
   */
  async installAndRestart(): Promise<{ ok: boolean; error?: string }> {
    this.activeInstall ??= this.runInstall().then((result) => {
      // After a successful launch the app is about to quit, so later calls must not start it again.
      if (!result.ok) this.activeInstall = null;
      return result;
    });
    return this.activeInstall;
  }

  /** Puts the verified AppImage in place of the one this process runs from and returns its path. */
  private async replaceAppImage(installer: { path: string; sha256: string }, target: string): Promise<string> {
    // Renaming works while the old file runs, but only within one filesystem, so copy next to it first.
    const staged = `${target}.update`;
    try {
      await fs.promises.copyFile(installer.path, staged);
      if ((await sha256File(staged)) !== installer.sha256) throw new Error('The copied update is damaged.');
      await fs.promises.chmod(staged, 0o755);
      await fs.promises.rename(staged, target);
      return target;
    } catch (err) {
      await fs.promises.rm(staged, { force: true }).catch(() => undefined);
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Could not replace ${path.basename(target)}. Download the update from the release page. (${reason})`);
    }
  }

  private async runInstall(): Promise<{ ok: boolean; error?: string }> {
    const installer = this.verifiedInstaller;
    if (this.state.status !== 'ready-to-install' || !installer || !fs.existsSync(installer.path)) {
      return { ok: false, error: 'Downloaded installer file is missing. Download the update again.' };
    }

    try {
      if (!(await this.confirmInstallSource(installer.repo))) return { ok: false, error: 'Update cancelled.' };
      if ((await sha256File(installer.path)) !== installer.sha256) {
        this.verifiedInstaller = null;
        fs.rmSync(installer.path, { force: true });
        const error = 'The installer changed after it was verified and was deleted. Download the update again.';
        this.fail(error);
        return { ok: false, error };
      }

      const appImage = runningAppImage();
      const target = appImage ? await this.replaceAppImage(installer, appImage) : installer.path;

      // An AppImage starts before this process exits, so it needs the lock.
      releaseSingleInstanceLock();
      if (process.platform === 'win32') {
        // Without --force-run, a silent install does not start the app again.
        const isNsisSetup = /setup|installer/i.test(path.basename(installer.path));
        await launchDetached(installer.path, isNsisSetup ? ['/S', '--updated', '--force-run'] : []);
      } else if (appImage) {
        await launchDetached(target, []);
      } else {
        const openError = await shell.openPath(installer.path);
        if (openError) throw new Error(openError);
      }

      setTimeout(() => {
        app.quit();
      }, 350);
      return { ok: true };
    } catch (err) {
      acquireSingleInstanceLock();
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to launch installer.',
      };
    }
  }
}
