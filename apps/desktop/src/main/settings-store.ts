import fs from 'node:fs';
import path from 'node:path';
import {
  AppSettingsSchema,
  DEFAULT_APP_SETTINGS,
  DEFAULT_STARTER_REGEX_PRESETS,
  POETOOLKIT_GITHUB_REPO,
  type AppSettings,
} from '@poetoolkit/core';
import type { LocalSqliteStore } from '@poetoolkit/native-os';

const SQLITE_SETTINGS_KEY = 'app_settings';

/** What happened to stored settings that failed validation. */
export interface SettingsRecovery {
  /** File name (in the user-data directory) of the untouched copy, or `null` if it could not be written. */
  backup: string | null;
  /** Top-level settings reset to their defaults, or `'all'` when nothing could be kept. */
  reset: string[] | 'all';
}

/** Validates stored settings, dropping only the top-level keys that are invalid. */
function salvageSettings(stored: unknown): { settings: AppSettings; reset: string[] } | null {
  const parsed = AppSettingsSchema.safeParse(stored);
  if (parsed.success) return { settings: parsed.data, reset: [] };
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null;
  const reset = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
  const kept = Object.fromEntries(Object.entries(stored).filter(([key]) => !reset.includes(key)));
  const retried = AppSettingsSchema.safeParse(kept);
  return retried.success ? { settings: retried.data, reset } : null;
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Persistent, Zod-validated configuration store backed by both our local SQLite database
 * (`kv_state`) and an atomic human-readable JSON mirror (`poetoolkit-settings.json`).
 *
 * Automatically migrates existing JSON settings into SQLite on first launch and ensures
 * preferences, hotkeys, custom regex presets, and window layouts survive app updates. Stored
 * settings that fail validation are backed up, and only the invalid top-level keys are reset.
 */
export class JsonSettingsStore {
  private readonly filePath: string;
  private cached: AppSettings;
  /** Set when the stored settings failed validation at startup; `null` otherwise. */
  recovery: SettingsRecovery | null = null;

  constructor(
    userDataDir: string,
    defaultClientLogPath?: string | null,
    private readonly localDb?: LocalSqliteStore,
  ) {
    this.filePath = path.join(userDataDir, 'poetoolkit-settings.json');
    this.cached = this.load(defaultClientLogPath);
  }

  private load(defaultClientLogPath?: string | null): AppSettings {
    let rejected: unknown = null;

    // 1. Primary source: SQLite kv_state
    if (this.localDb) {
      const fromDb = this.localDb.getJson<unknown>(SQLITE_SETTINGS_KEY);
      if (fromDb) {
        rejected = fromDb;
        const parsed = AppSettingsSchema.safeParse(fromDb);
        if (parsed.success) {
          const settings = parsed.data;
          let migrated = false;
          if (!settings.clientLogPath && defaultClientLogPath) {
            settings.clientLogPath = defaultClientLogPath;
            migrated = true;
          }
          if (settings.updates.githubRepo === 'poetoolkit/poetoolkit') {
            settings.updates.githubRepo = POETOOLKIT_GITHUB_REPO;
            migrated = true;
          }
          if (migrated) {
            this.persist(settings);
          }
          return settings;
        }
      }
    }

    // 2. Fallback / migration from legacy JSON file
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        rejected ??= raw;
        const parsed = AppSettingsSchema.safeParse(JSON.parse(raw));
        if (parsed.success) {
          const settings = parsed.data;
          if (!settings.clientLogPath && defaultClientLogPath) {
            settings.clientLogPath = defaultClientLogPath;
          }
          if (settings.updates.githubRepo === 'poetoolkit/poetoolkit') {
            settings.updates.githubRepo = POETOOLKIT_GITHUB_REPO;
          }
          this.localDb?.setJson(SQLITE_SETTINGS_KEY, settings);
          return settings;
        }
      }
    } catch {
      // Fall back to safe defaults if config is corrupted
    }

    // 3. Neither copy is valid: back it up before it is overwritten, and keep what still validates
    if (rejected) {
      const backup = this.backUpRejected(rejected);
      const salvaged = salvageSettings(typeof rejected === 'string' ? tryParseJson(rejected) : rejected);
      this.recovery = { backup, reset: salvaged?.reset ?? 'all' };
      if (salvaged) {
        salvaged.settings.clientLogPath ||= defaultClientLogPath ?? '';
        this.persist(salvaged.settings);
        return salvaged.settings;
      }
    }

    // 4. Fresh install defaults with curated Vendor & Stash starter presets
    const fresh: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      clientLogPath: defaultClientLogPath ?? '',
      savedRegexPresets: DEFAULT_STARTER_REGEX_PRESETS.map((preset, idx) => ({
        ...preset,
        id: `starter_${idx + 1}`,
        createdAtMs: Date.now() - (DEFAULT_STARTER_REGEX_PRESETS.length - idx) * 1000,
      })),
    };
    this.persist(fresh);
    return fresh;
  }

  private backUpRejected(rejected: unknown): string | null {
    const name = `poetoolkit-settings.rejected-${Date.now()}.json`;
    try {
      const text = typeof rejected === 'string' ? rejected : JSON.stringify(rejected, null, 2);
      fs.writeFileSync(path.join(path.dirname(this.filePath), name), text, 'utf8');
      return name;
    } catch {
      return null;
    }
  }

  get(): AppSettings {
    return this.cached;
  }

  update(patch: Partial<AppSettings>): AppSettings {
    const merged = AppSettingsSchema.parse({
      ...this.cached,
      ...patch,
      hotkeys: {
        ...this.cached.hotkeys,
        ...(patch.hotkeys ?? {}),
      },
      panelLayouts: {
        ...this.cached.panelLayouts,
        ...(patch.panelLayouts ?? {}),
      },
      stashSearch: {
        ...this.cached.stashSearch,
        ...(patch.stashSearch ?? {}),
        rail: {
          ...this.cached.stashSearch.rail,
          ...(patch.stashSearch?.rail ?? {}),
        },
      },
      vendorAutomation: {
        ...this.cached.vendorAutomation,
        ...(patch.vendorAutomation ?? {}),
      },
      updates: {
        ...this.cached.updates,
        ...(patch.updates ?? {}),
      },
      plugins: patch.plugins
        ? {
            ...this.cached.plugins,
            ...patch.plugins,
          }
        : this.cached.plugins,
    });
    this.cached = merged;
    this.persist(merged);
    return merged;
  }

  private persist(settings: AppSettings): void {
    try {
      this.localDb?.setJson(SQLITE_SETTINGS_KEY, settings);
    } catch {
      // Non-fatal SQLite mirror failure
    }
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Non-fatal JSON persistence failure
    }
  }
}
