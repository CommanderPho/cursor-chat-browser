/** Smoke: list headers for Spike3D workspace + FTS + open state. */
import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import os from 'os';
import path from 'path';

const user = path.join(os.homedir(), 'AppData', 'Roaming', 'Cursor', 'User');
const globalDb = path.join(user, 'globalStorage', 'state.vscdb');
const searchDb = path.join(user, 'globalStorage', 'conversation-search.db');
const wsId = '75bbe01216876825f7cb11f2fa10ac79';

const gdb = new DatabaseSync(globalDb, { readOnly: true });
const headers = gdb.prepare(
  `SELECT composerId, json_extract(value,'$.name') AS name, lastUpdatedAt
   FROM composerHeaders WHERE workspaceId = ? ORDER BY lastUpdatedAt DESC LIMIT 5`
).all(wsId);
console.log('headers', headers.length, headers.map((h) => h.name));
gdb.close();

const sdb = new DatabaseSync(searchDb, { readOnly: true });
const hits = sdb.prepare(
  `SELECT c.id, c.title, snippet(conversation_fts, 1, '[', ']', '…', 10) AS snip
   FROM conversation_fts
   JOIN conversations c ON c.fts_rowid = conversation_fts.rowid
   WHERE conversation_fts MATCH ?
   ORDER BY c.updated_at DESC LIMIT 3`
).all('"sidebar"* AND "plugin"*');
console.log('fts', hits);
sdb.close();

const wsDb = path.join(user, 'workspaceStorage', wsId, 'state.vscdb');
const wdb = new DatabaseSync(wsDb, { readOnly: true });
const row = wdb.prepare(`SELECT value AS v FROM ItemTable WHERE key = 'composer.composerData'`).get();
const text = typeof row.v === 'string' ? row.v : Buffer.from(row.v).toString('utf8');
const data = JSON.parse(text);
console.log('openState', {
  selected: data.selectedComposerIds,
  focused: data.lastFocusedComposerIds,
});
wdb.close();
console.log('smoke_ok');
