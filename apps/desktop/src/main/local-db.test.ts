import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openLocalDatabase } from './local-db.js';

let dir: string;
let dbPath: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-local-db-'));
  dbPath = path.join(dir, 'poetoolkit.sqlite');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('opens a healthy database without a backup', () => {
  const first = openLocalDatabase(dir);
  first.localDb.setJson('k', 1);
  first.localDb.close();
  const again = openLocalDatabase(dir);
  expect(again.corruptBackupName).toBeNull();
  expect(again.localDb.getJson('k')).toBe(1);
  again.localDb.close();
});

it('sets a damaged database aside and starts a new one', () => {
  const garbage = 'not a database '.repeat(400);
  fs.writeFileSync(dbPath, garbage);
  const { localDb, corruptBackupName } = openLocalDatabase(dir);
  localDb.setJson('k', 1);
  expect(localDb.getJson('k')).toBe(1);
  localDb.close();
  expect(fs.readFileSync(path.join(dir, corruptBackupName!), 'utf8')).toBe(garbage);
});

it('leaves the file alone when it cannot be opened for another reason', () => {
  fs.mkdirSync(dbPath);
  expect(() => openLocalDatabase(dir)).toThrow(/unable to open/);
  expect(fs.readdirSync(dir)).toEqual(['poetoolkit.sqlite']);
});
