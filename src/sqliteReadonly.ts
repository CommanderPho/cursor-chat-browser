export type SqlRow = Record<string, unknown>;
type SQLInputValue = null | number | bigint | string | Uint8Array | Buffer;

type DatabaseSyncLike = {
  prepare: (sql: string) => {
    all: (...params: SQLInputValue[]) => unknown[];
    get: (...params: SQLInputValue[]) => unknown;
  };
  close: () => void;
};

function loadDatabaseSync(): new (path: string, options?: { readOnly?: boolean }) => DatabaseSyncLike {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('node:sqlite') as { DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => DatabaseSyncLike };
    return mod.DatabaseSync;
  } catch (err) {
    throw new Error(
      'Chat Browser requires node:sqlite in the Extension Host (Node 22+ / recent Cursor). ' +
        String(err instanceof Error ? err.message : err)
    );
  }
}

export function openReadonlyDb(dbPath: string): DatabaseSyncLike {
  const DatabaseSync = loadDatabaseSync();
  return new DatabaseSync(dbPath, { readOnly: true });
}

export function queryAll(dbPath: string, sql: string, params: SQLInputValue[] = []): SqlRow[] {
  const db = openReadonlyDb(dbPath);
  try {
    const stmt = db.prepare(sql);
    return stmt.all(...params) as SqlRow[];
  } finally {
    db.close();
  }
}

export function queryGet(dbPath: string, sql: string, params: SQLInputValue[] = []): SqlRow | undefined {
  const db = openReadonlyDb(dbPath);
  try {
    const stmt = db.prepare(sql);
    return stmt.get(...params) as SqlRow | undefined;
  } finally {
    db.close();
  }
}
