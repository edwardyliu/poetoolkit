import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { LocalSqliteStore } from '@poetoolkit/native-os';
import { JsonSettingsStore } from './settings-store.js';

let dir: string;
let db: LocalSqliteStore;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-settings-'));
  db = new LocalSqliteStore(':memory:');
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const jsonPath = () => path.join(dir, 'poetoolkit-settings.json');

it('resets only the invalid top-level settings and backs up the rejected copy', () => {
  const store = new JsonSettingsStore(dir, null, db);
  expect(store.recovery).toBeNull();
  const broken = { ...store.update({ league: 'MINE' }), overlayOpacity: 99 };
  db.setJson('app_settings', broken);
  fs.writeFileSync(jsonPath(), JSON.stringify(broken));

  const reopened = new JsonSettingsStore(dir, null, db);
  expect(reopened.get()).toMatchObject({ league: 'MINE', overlayOpacity: 0.94 });
  expect(reopened.recovery?.reset).toEqual(['overlayOpacity']);
  const backup = JSON.parse(fs.readFileSync(path.join(dir, reopened.recovery!.backup!), 'utf8'));
  expect(backup).toEqual(broken);

  // The repaired settings are stored, so the next start is clean.
  expect(new JsonSettingsStore(dir, null, db).recovery).toBeNull();
});

it('backs up an unreadable settings file before writing defaults', () => {
  fs.writeFileSync(jsonPath(), '{"league": "MINE"');
  const store = new JsonSettingsStore(dir, null, db);
  expect(store.recovery?.reset).toBe('all');
  expect(fs.readFileSync(path.join(dir, store.recovery!.backup!), 'utf8')).toBe('{"league": "MINE"');
  expect(store.get().savedRegexPresets.length).toBeGreaterThan(0);
});
