/**
 * Opens the SQLite store at startup and recovers from a damaged database file.
 *
 * @module
 */
import fs from 'node:fs';
import path from 'node:path';
import { LocalSqliteStore } from '@poetoolkit/native-os';

const SQLITE_CORRUPT = 11;
const SQLITE_NOTADB = 26;

/** Result of {@link openLocalDatabase}. */
export interface OpenedLocalDatabase {
  /** The open store. */
  localDb: LocalSqliteStore;
  /** File name of the damaged database that was set aside, or `null` when it opened normally. */
  corruptBackupName: string | null;
}

function isCorruptDatabaseError(err: unknown): boolean {
  const errcode = (err as { errcode?: unknown } | null)?.errcode;
  // The low byte of an extended SQLite result code is the primary code.
  return typeof errcode === 'number' && [SQLITE_CORRUPT, SQLITE_NOTADB].includes(errcode & 0xff);
}

/**
 * Opens `poetoolkit.sqlite`. A damaged file is renamed to `poetoolkit.corrupt-<time>.sqlite` and
 * replaced by a new database; any other error (a locked file, missing permission) is thrown.
 *
 * @param userDataDir - Directory that holds the database.
 * @returns The store, and the backup's name when the old file was damaged.
 */
export function openLocalDatabase(userDataDir: string): OpenedLocalDatabase {
  const dbPath = path.join(userDataDir, 'poetoolkit.sqlite');
  try {
    return { localDb: new LocalSqliteStore(dbPath), corruptBackupName: null };
  } catch (err) {
    if (!isCorruptDatabaseError(err)) throw err;
    const corruptBackupName = `poetoolkit.corrupt-${Date.now()}.sqlite`;
    // The journal files go first: a new database must never pick up the old ones.
    for (const suffix of ['-wal', '-shm', '']) {
      if (fs.existsSync(dbPath + suffix)) {
        fs.renameSync(dbPath + suffix, path.join(userDataDir, corruptBackupName + suffix));
      }
    }
    return { localDb: new LocalSqliteStore(dbPath), corruptBackupName };
  }
}
