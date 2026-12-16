import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { queryAll, queryGet } from './sqliteReadonly';
import type {
  ChatHeader,
  ChatListItem,
  ChatMetadata,
  ListChatsOptions,
  PreviewMode,
  PreviewPart,
  PreviewPartRole,
  WorkspaceLocation,
} from './types';

const PREVIEW_CHARS = 240;
/** Larger window so recent mode can split user vs agent turns. */
const RECENT_TAIL_CHARS = 900;
const RECENT_MAX_PARTS = 5;
const RECENT_PART_CHARS = 140;

function cursorUserDir(): string {
  return path.join(os.homedir(), 'AppData', 'Roaming', 'Cursor', 'User');
}

export function globalStateDbPath(): string {
  return path.join(cursorUserDir(), 'globalStorage', 'state.vscdb');
}

export function conversationSearchDbPath(): string {
  return path.join(cursorUserDir(), 'globalStorage', 'conversation-search.db');
}

export function workspaceStorageRoot(): string {
  return path.join(cursorUserDir(), 'workspaceStorage');
}

function decodeWorkspaceUri(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function normalizeFsPath(p: string): string {
  let s = p.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(s)) {
    s = s[0].toLowerCase() + s.slice(1);
  }
  return s.replace(/\/+$/, '');
}

function fileUriToFsPath(uri: string): string | undefined {
  const decoded = decodeWorkspaceUri(uri);
  if (decoded.startsWith('file:///')) {
    let rest = decoded.slice('file:///'.length);
    // file:///c%3A/... already decoded above to file:///c:/...
    if (/^[a-zA-Z]:\//.test(rest) || /^[a-zA-Z]%3A/i.test(rest)) {
      return normalizeFsPath(rest);
    }
    return normalizeFsPath(rest);
  }
  if (decoded.startsWith('file://')) {
    return normalizeFsPath(decoded.slice('file://'.length));
  }
  return undefined;
}

function unknownWorkspaceLocation(id: string): WorkspaceLocation {
  const short = id ? id.slice(0, 8) : 'unknown';
  return {
    id,
    kind: 'unknown',
    workspaceLabel: id ? `Workspace ${short}` : 'No workspace',
    folderLabel: 'Unknown folder',
  };
}

function locationFromWorkspaceJson(id: string, raw: { folder?: string; workspace?: string }): WorkspaceLocation {
  if (raw.workspace) {
    const fsPath = fileUriToFsPath(raw.workspace);
    if (fsPath) {
      const base = path.basename(fsPath);
      const parent = path.basename(path.dirname(fsPath));
      return {
        id,
        kind: 'workspace',
        fsPath,
        workspaceLabel: base || fsPath,
        folderLabel: parent || base || 'Unknown folder',
      };
    }
  }
  if (raw.folder) {
    const fsPath = fileUriToFsPath(raw.folder);
    if (fsPath) {
      const base = path.basename(fsPath);
      const parent = path.basename(path.dirname(fsPath));
      return {
        id,
        kind: 'folder',
        fsPath,
        workspaceLabel: base || fsPath,
        folderLabel: parent || base || 'Unknown folder',
      };
    }
  }
  return unknownWorkspaceLocation(id);
}

let workspaceLocationCache: Map<string, WorkspaceLocation> | undefined;

/** Map Cursor workspaceStorage ids → folder / .code-workspace labels. */
export function loadWorkspaceLocations(): Map<string, WorkspaceLocation> {
  if (workspaceLocationCache) {
    return workspaceLocationCache;
  }
  const map = new Map<string, WorkspaceLocation>();
  const root = workspaceStorageRoot();
  if (!fs.existsSync(root)) {
    workspaceLocationCache = map;
    return map;
  }
  for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) {
      continue;
    }
    const wjsonPath = path.join(root, dir.name, 'workspace.json');
    if (!fs.existsSync(wjsonPath)) {
      map.set(dir.name, unknownWorkspaceLocation(dir.name));
      continue;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(wjsonPath, 'utf8')) as { folder?: string; workspace?: string };
      map.set(dir.name, locationFromWorkspaceJson(dir.name, raw));
    } catch {
      map.set(dir.name, unknownWorkspaceLocation(dir.name));
    }
  }
  workspaceLocationCache = map;
  return map;
}

export function clearWorkspaceLocationCache(): void {
  workspaceLocationCache = undefined;
}

export function resolveWorkspaceLocation(workspaceId: string | undefined): WorkspaceLocation {
  if (!workspaceId) {
    return unknownWorkspaceLocation('');
  }
  const map = loadWorkspaceLocations();
  return map.get(workspaceId) ?? unknownWorkspaceLocation(workspaceId);
}

/** Case-insensitive on Windows so `C:/Proj` and `c:/proj` match. */
function pathKey(p: string): string {
  const n = normalizeFsPath(p);
  return os.platform() === 'win32' ? n.toLowerCase() : n;
}

/**
 * Segments of `candidate` below `root`.
 * `root` itself is 0; `root/a/b` is 2. Undefined when candidate is not under root.
 */
function relativeDepth(root: string, candidate: string): number | undefined {
  const r = pathKey(root);
  const c = pathKey(candidate);
  if (c === r) {
    return 0;
  }
  const prefix = r.endsWith('/') ? r : `${r}/`;
  if (!c.startsWith(prefix)) {
    return undefined;
  }
  const rest = c.slice(prefix.length);
  if (!rest) {
    return 0;
  }
  return rest.split('/').filter(Boolean).length;
}

function readWorkspaceScanDepth(): number {
  const raw = vscode.workspace.getConfiguration('cursorChatBrowser').get<number>('workspaceScanDepth', 3);
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return 3;
  }
  return Math.max(0, Math.floor(raw));
}

function workspaceSignature(): string {
  const file = vscode.workspace.workspaceFile
    ? normalizeFsPath(vscode.workspace.workspaceFile.fsPath)
    : '';
  const folders = (vscode.workspace.workspaceFolders ?? [])
    .map((folder) => normalizeFsPath(folder.uri.fsPath))
    .sort();
  return `${file}\n${folders.join('\n')}`;
}

export interface RelatedWorkspaceScope {
  /** Undefined when the window has no workspace file and no folders. Empty array matches no chats. */
  ids: string[] | undefined;
  /** Store used for open/focused highlighting: the .code-workspace file, else the single folder. */
  activeId: string | undefined;
  signature: string;
  depth: number;
}

let relatedScopeCache: RelatedWorkspaceScope | undefined;

/** Drop the related-workspace set and the workspace.json index so the next resolve reloads both. */
export function clearRelatedWorkspaceCache(): void {
  relatedScopeCache = undefined;
  clearWorkspaceLocationCache();
}

/** Add every store whose path equals `target`. Returns the first id, used as the active store. */
function addExactPathIds(locations: Map<string, WorkspaceLocation>, target: string, ids: Set<string>): string | undefined {
  const key = pathKey(target);
  let first: string | undefined;
  for (const loc of locations.values()) {
    if (!loc.fsPath || pathKey(loc.fsPath) !== key) {
      continue;
    }
    ids.add(loc.id);
    first ??= loc.id;
  }
  return first;
}

function computeRelatedWorkspaceScope(signature: string, depth: number): RelatedWorkspaceScope {
  const filePath = vscode.workspace.workspaceFile
    ? normalizeFsPath(vscode.workspace.workspaceFile.fsPath)
    : undefined;
  const roots = (vscode.workspace.workspaceFolders ?? []).map((folder) => normalizeFsPath(folder.uri.fsPath));

  if (!filePath && roots.length === 0) {
    return { signature, depth, activeId: undefined, ids: undefined };
  }

  const locations = loadWorkspaceLocations();
  const ids = new Set<string>();
  const activeId = filePath
    ? addExactPathIds(locations, filePath, ids)
    : roots.length === 1
      ? addExactPathIds(locations, roots[0], ids)
      : undefined;

  for (const loc of locations.values()) {
    if (!loc.fsPath) {
      continue;
    }
    for (const root of roots) {
      const d = relativeDepth(root, loc.fsPath);
      if (d !== undefined && d <= depth) {
        ids.add(loc.id);
        break;
      }
    }
  }

  return { signature, depth, activeId, ids: Array.from(ids) };
}

/**
 * Workspace file + open roots + stores nested up to workspaceScanDepth.
 * Reused until `force`, a workspace signature change, or a depth change.
 * Recomputing reloads workspace.json.
 */
export function resolveRelatedWorkspaceScope(force = false): RelatedWorkspaceScope {
  const depth = readWorkspaceScanDepth();
  const signature = workspaceSignature();
  if (
    !force &&
    relatedScopeCache &&
    relatedScopeCache.signature === signature &&
    relatedScopeCache.depth === depth
  ) {
    return relatedScopeCache;
  }
  clearWorkspaceLocationCache();
  const scope = computeRelatedWorkspaceScope(signature, depth);
  relatedScopeCache = scope;
  return scope;
}

/** Active workspace store for open-chat highlighting. */
export function resolveCurrentWorkspaceStorageId(): string | undefined {
  return resolveRelatedWorkspaceScope().activeId;
}

export interface OpenChatState {
  selectedComposerIds: string[];
  lastFocusedComposerIds: string[];
  pinnedComposerIds: string[];
}

export function readOpenChatState(workspaceStorageId: string | undefined): OpenChatState {
  const empty: OpenChatState = { selectedComposerIds: [], lastFocusedComposerIds: [], pinnedComposerIds: [] };
  if (!workspaceStorageId) {
    return empty;
  }
  const dbPath = path.join(workspaceStorageRoot(), workspaceStorageId, 'state.vscdb');
  if (!fs.existsSync(dbPath)) {
    return empty;
  }
  try {
    const composerRow = queryGet(dbPath, "SELECT value AS v FROM ItemTable WHERE key = 'composer.composerData'");
    const pinnedRow = queryGet(dbPath, "SELECT value AS v FROM ItemTable WHERE key = 'cursor/pinnedComposers'");
    const out = { ...empty };
    if (composerRow?.v != null) {
      const text = blobToString(composerRow.v);
      const data = JSON.parse(text) as { selectedComposerIds?: string[]; lastFocusedComposerIds?: string[] };
      out.selectedComposerIds = data.selectedComposerIds ?? [];
      out.lastFocusedComposerIds = data.lastFocusedComposerIds ?? [];
    }
    if (pinnedRow?.v != null) {
      const text = blobToString(pinnedRow.v);
      const data = JSON.parse(text) as string[];
      out.pinnedComposerIds = Array.isArray(data) ? data : [];
    }
    return out;
  } catch (err) {
    console.warn('[cursor-chat-browser] readOpenChatState failed', err);
    return empty;
  }
}

function blobToString(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value instanceof Uint8Array) {
    return Buffer.from(value).toString('utf8');
  }
  if (Buffer.isBuffer(value)) {
    return value.toString('utf8');
  }
  return String(value);
}

function parseHeaderValue(value: unknown): Partial<ChatHeader> & { name?: string; subtitle?: string; isDraft?: boolean; unifiedMode?: string } {
  try {
    const data = JSON.parse(blobToString(value)) as Record<string, unknown>;
    return {
      name: typeof data.name === 'string' ? data.name : '',
      subtitle: typeof data.subtitle === 'string' ? data.subtitle : '',
      isDraft: Boolean(data.isDraft),
      unifiedMode: typeof data.unifiedMode === 'string' ? data.unifiedMode : '',
    };
  } catch {
    return { name: '', subtitle: '', isDraft: false, unifiedMode: '' };
  }
}

export function listComposerHeaders(workspaceIds: string[] | undefined, includeAllWorkspaces: boolean): ChatHeader[] {
  const dbPath = globalStateDbPath();
  if (!fs.existsSync(dbPath)) {
    return [];
  }

  let sql = `
    SELECT composerId, workspaceId, createdAt, lastUpdatedAt, isArchived, isSubagent, value
    FROM composerHeaders
  `;
  const params: string[] = [];
  if (!includeAllWorkspaces && workspaceIds) {
    if (workspaceIds.length === 0) {
      return [];
    }
    sql += ` WHERE workspaceId IN (${workspaceIds.map(() => '?').join(',')})`;
    params.push(...workspaceIds);
  }
  sql += ' ORDER BY lastUpdatedAt DESC';

  const rows = queryAll(dbPath, sql, params);
  const out: ChatHeader[] = [];
  for (const row of rows) {
    const parsed = parseHeaderValue(row.value);
    out.push({
      composerId: String(row.composerId),
      workspaceId: String(row.workspaceId ?? ''),
      name: parsed.name || '(untitled)',
      subtitle: parsed.subtitle || '',
      createdAt: Number(row.createdAt ?? 0),
      lastUpdatedAt: Number(row.lastUpdatedAt ?? 0),
      isDraft: Boolean(parsed.isDraft),
      isArchivedCursor: Number(row.isArchived ?? 0) === 1,
      isSubagent: Number(row.isSubagent ?? 0) === 1,
      unifiedMode: parsed.unifiedMode || '',
    });
  }
  return out;
}

export function escapeFtsQuery(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  // Quote tokens so punctuation/titles don't break FTS5.
  const tokens = trimmed
    .split(/\s+/)
    .map((t) => t.replace(/"/g, '""'))
    .filter(Boolean)
    .map((t) => `"${t}"*`);
  return tokens.join(' AND ');
}

/** Pull `tag:foo` / `tag:a-*-bar` tokens out of the search box; remainder is title/body text. */
export function parseSearchQuery(raw: string): { textQuery: string; tagPatterns: string[] } {
  const tagPatterns: string[] = [];
  const textParts: string[] = [];
  for (const token of raw.trim().split(/\s+/).filter(Boolean)) {
    const m = /^tag:(.+)$/i.exec(token);
    if (m?.[1]) {
      tagPatterns.push(m[1].toLowerCase());
    } else {
      textParts.push(token);
    }
  }
  return { textQuery: textParts.join(' '), tagPatterns };
}

function tagMatchesPattern(tag: string, pattern: string): boolean {
  if (!pattern.includes('*')) {
    return tag === pattern;
  }
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i').test(tag);
}

function chatMatchesTagPatterns(tags: string[], patterns: string[]): boolean {
  if (!patterns.length) {
    return true;
  }
  const lower = tags.map((t) => t.toLowerCase());
  return patterns.every((p) => lower.some((t) => tagMatchesPattern(t, p)));
}

export interface SearchHit {
  id: string;
  title: string;
  snippet: string;
  updatedAt: number;
}

export function searchConversations(query: string, limit = 200): SearchHit[] {
  const dbPath = conversationSearchDbPath();
  if (!fs.existsSync(dbPath) || !query.trim()) {
    return [];
  }
  const fts = escapeFtsQuery(query);
  if (!fts) {
    return [];
  }
  try {
    const rows = queryAll(
      dbPath,
      `
      SELECT c.id AS id, c.title AS title, c.updated_at AS updatedAt,
             snippet(conversation_fts, 1, '[', ']', '…', 14) AS snip
      FROM conversation_fts
      JOIN conversations c ON c.fts_rowid = conversation_fts.rowid
      WHERE conversation_fts MATCH ?
      ORDER BY c.updated_at DESC
      LIMIT ?
      `,
      [fts, limit]
    );
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title ?? ''),
      snippet: String(r.snip ?? ''),
      updatedAt: Number(r.updatedAt ?? 0),
    }));
  } catch (err) {
    console.warn('[cursor-chat-browser] searchConversations failed', err);
    return [];
  }
}

export interface ConversationPreview {
  head: string;
  tail: string;
  bodyLen: number;
}

function collapseWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function truncatePreview(s: string, max = PREVIEW_CHARS): string {
  const t = collapseWs(s);
  if (t.length <= max) {
    return t;
  }
  return t.slice(0, max - 1).trimEnd() + '…';
}

function extractInitialUserQuery(head: string): string | undefined {
  const open = head.indexOf('<user_query>');
  if (open < 0 || open > 80) {
    return undefined;
  }
  const start = open + '<user_query>'.length;
  const close = head.indexOf('</user_query>', start);
  const raw = close >= 0 ? head.slice(start, close) : head.slice(start);
  const t = truncatePreview(raw);
  return t || undefined;
}

/** Cursor FTS bodies are newline-joined turns without roles; classify by agent speech patterns. */
const AGENT_LINE_RE =
  /^(I'll |I'|I will |Looking |Checking |Next |Done\.|Fixed:|Cause:|Implementing |Updating |Using |Confirmed|That |Here's |Here are |The |Saved |Reload |Restyled |Preview |No matching|Supermemory|Wiring |Group |Chat |Default |Types |Also |Good |Compile |Force |Mark )/i;

function stripUserQueryTags(text: string): string {
  return text
    .replace(/<\/?user_query>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyParagraph(raw: string): PreviewPartRole {
  const t = raw.trim();
  if (/<user_query>/i.test(t) || /<\/user_query>/i.test(t)) {
    return 'user';
  }
  if (AGENT_LINE_RE.test(t)) {
    return 'agent';
  }
  // Long explanatory agent dumps (fixes, file lists) without a clear opener
  if (t.length > 180 && /\b(Fixed:|Cause:|Files\b|Implemented|Reload the)/i.test(t)) {
    return 'agent';
  }
  return 'user';
}

function parseRecentParts(tail: string, bodyLen: number): PreviewPart[] {
  let text = tail;
  if (bodyLen > text.length) {
    const firstNl = text.indexOf('\n');
    if (firstNl >= 0 && firstNl < 100) {
      text = text.slice(firstNl + 1);
    }
  }
  const paragraphs = text
    .split('\n')
    .map((p) => stripUserQueryTags(p))
    .filter(Boolean);
  const parts: PreviewPart[] = [];
  for (const p of paragraphs) {
    const role = classifyParagraph(p);
    const clipped = truncatePreview(p, RECENT_PART_CHARS);
    if (!clipped) {
      continue;
    }
    const last = parts[parts.length - 1];
    if (last && last.role === role) {
      last.text = truncatePreview(`${last.text} ${clipped}`, RECENT_PART_CHARS * 2);
    } else {
      parts.push({ role, text: clipped });
    }
  }
  return parts.slice(-RECENT_MAX_PARTS);
}

/** Batched head/tail substrings from conversation FTS (not full bodies). */
export function loadConversationPreviews(ids: string[]): Map<string, ConversationPreview> {
  const out = new Map<string, ConversationPreview>();
  const dbPath = conversationSearchDbPath();
  if (!ids.length || !fs.existsSync(dbPath)) {
    return out;
  }
  const unique = Array.from(new Set(ids.filter(Boolean)));
  const chunkSize = 400;
  try {
    for (let i = 0; i < unique.length; i += chunkSize) {
      const chunk = unique.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = queryAll(
        dbPath,
        `
        SELECT c.id AS id,
               length(conversation_fts.body) AS bodyLen,
               substr(conversation_fts.body, 1, ?) AS head,
               CASE
                 WHEN length(conversation_fts.body) > ?
                 THEN substr(conversation_fts.body, length(conversation_fts.body) - ? + 1, ?)
                 ELSE conversation_fts.body
               END AS tail
        FROM conversations c
        JOIN conversation_fts ON conversation_fts.rowid = c.fts_rowid
        WHERE c.id IN (${placeholders})
        `,
        [PREVIEW_CHARS, RECENT_TAIL_CHARS, RECENT_TAIL_CHARS, RECENT_TAIL_CHARS, ...chunk]
      );
      for (const r of rows) {
        const id = String(r.id ?? '');
        if (!id) {
          continue;
        }
        out.set(id, {
          head: String(r.head ?? ''),
          tail: String(r.tail ?? ''),
          bodyLen: Number(r.bodyLen ?? 0),
        });
      }
    }
  } catch (err) {
    console.warn('[cursor-chat-browser] loadConversationPreviews failed', err);
  }
  return out;
}

interface ResolvedPreview {
  listSummary?: string;
  listSummaryParts?: PreviewPart[];
}

function resolveListSummary(
  mode: PreviewMode,
  subtitle: string,
  preview: ConversationPreview | undefined
): ResolvedPreview {
  if (mode === 'hidden') {
    return {};
  }
  if (mode === 'activity') {
    return { listSummary: subtitle || undefined };
  }
  if (!preview || preview.bodyLen <= 0) {
    return { listSummary: subtitle || undefined };
  }
  if (mode === 'initial') {
    const fromTag = extractInitialUserQuery(preview.head);
    const text = fromTag || truncatePreview(preview.head);
    return { listSummary: text || subtitle || undefined };
  }
  // recent — structured user/agent parts when possible
  const parts = parseRecentParts(preview.tail, preview.bodyLen);
  if (parts.length) {
    return { listSummaryParts: parts };
  }
  const text = truncatePreview(preview.tail);
  if (!text) {
    return { listSummary: subtitle || undefined };
  }
  return {
    listSummary: preview.bodyLen > RECENT_TAIL_CHARS ? '…' + text.replace(/^\…/, '') : text,
  };
}

/** Tag lists in stored order; empty lists sort after any tagged chat. Same tags: newer update first. */
function compareByTags(a: ChatListItem, b: ChatListItem): number {
  const tagsA = a.meta.tags ?? [];
  const tagsB = b.meta.tags ?? [];
  if (tagsA.length === 0 || tagsB.length === 0) {
    if (tagsA.length === tagsB.length) {
      return b.lastUpdatedAt - a.lastUpdatedAt;
    }
    return tagsA.length === 0 ? 1 : -1;
  }
  const n = Math.min(tagsA.length, tagsB.length);
  for (let i = 0; i < n; i++) {
    const cmp = tagsA[i].localeCompare(tagsB[i], undefined, { sensitivity: 'base' });
    if (cmp !== 0) {
      return cmp;
    }
  }
  if (tagsA.length !== tagsB.length) {
    return tagsA.length - tagsB.length;
  }
  return b.lastUpdatedAt - a.lastUpdatedAt;
}

export function buildChatList(options: ListChatsOptions, metaById: Record<string, ChatMetadata>): ChatListItem[] {
  const workspaceId = options.workspaceId;
  const openState = readOpenChatState(workspaceId);
  const selected = new Set(openState.selectedComposerIds);
  const focused = new Set(openState.lastFocusedComposerIds);
  const cursorPinned = new Set(openState.pinnedComposerIds);
  const locations = loadWorkspaceLocations();

  let headers = listComposerHeaders(options.workspaceIds, options.includeAllWorkspaces);

  const { textQuery, tagPatterns } = parseSearchQuery(options.query);
  const searchHits = textQuery ? searchConversations(textQuery) : [];
  const hitMap = new Map(searchHits.map((h) => [h.id, h]));

  if (textQuery) {
    // Prefer FTS hits; also keep title-only matches from headers not in FTS.
    const q = textQuery.toLowerCase();
    const fromHeaders = headers.filter((h) => h.name.toLowerCase().includes(q) || h.subtitle.toLowerCase().includes(q));
    const byId = new Map<string, ChatHeader>();
    for (const h of headers) {
      if (hitMap.has(h.composerId)) {
        byId.set(h.composerId, h);
      }
    }
    for (const h of fromHeaders) {
      byId.set(h.composerId, h);
    }
    // Include FTS-only hits (other workspaces) when all-workspaces or when header missing
    if (options.includeAllWorkspaces) {
      for (const hit of searchHits) {
        if (!byId.has(hit.id)) {
          byId.set(hit.id, {
            composerId: hit.id,
            workspaceId: '',
            name: hit.title || '(untitled)',
            subtitle: '',
            createdAt: hit.updatedAt,
            lastUpdatedAt: hit.updatedAt,
            isDraft: false,
            isArchivedCursor: false,
            isSubagent: false,
            unifiedMode: '',
          });
        }
      }
    }
    headers = Array.from(byId.values());
  }

  const previewMode: PreviewMode = options.previewMode || 'recent';
  const filtered: Array<{
    h: ChatHeader;
    meta: ChatMetadata;
    pinned: boolean;
    isOpen: boolean;
  }> = [];
  for (const h of headers) {
    const meta = metaById[h.composerId] ?? {};
    if (!options.includeDrafts && h.isDraft) {
      continue;
    }
    if (!options.includeArchived && (h.isArchivedCursor || meta.archived)) {
      continue;
    }
    if (!options.includeSubagents && h.isSubagent) {
      continue;
    }
    const pinned = Boolean(meta.pinned) || cursorPinned.has(h.composerId);
    if (options.pinnedOnly && !pinned) {
      continue;
    }
    const isOpen = selected.has(h.composerId) || focused.has(h.composerId);
    if (options.openOnly && !isOpen) {
      continue;
    }
    if (tagPatterns.length && !chatMatchesTagPatterns(meta.tags ?? [], tagPatterns)) {
      continue;
    }
    filtered.push({ h, meta, pinned, isOpen });
  }

  const needFts = previewMode === 'initial' || previewMode === 'recent';
  const previewMap = needFts
    ? loadConversationPreviews(filtered.map((f) => f.h.composerId))
    : new Map<string, ConversationPreview>();

  const items: ChatListItem[] = filtered.map(({ h, meta, pinned, isOpen }) => {
    const loc = locations.get(h.workspaceId) ?? unknownWorkspaceLocation(h.workspaceId);
    const resolved = resolveListSummary(previewMode, h.subtitle, previewMap.get(h.composerId));
    return {
      ...h,
      isOpen,
      isFocused: focused.has(h.composerId),
      cursorPinned: cursorPinned.has(h.composerId),
      meta: {
        ...meta,
        pinned,
      },
      searchSnippet: hitMap.get(h.composerId)?.snippet,
      listSummary: resolved.listSummary,
      listSummaryParts: resolved.listSummaryParts,
      workspaceLabel: loc.workspaceLabel,
      folderLabel: loc.folderLabel,
    };
  });

  items.sort((a, b) => {
    if (options.chatSortBy === 'tags') {
      const aUntagged = !a.meta.tags?.length;
      const bUntagged = !b.meta.tags?.length;
      if (aUntagged !== bUntagged) {
        return aUntagged ? 1 : -1;
      }
    }
    const ap = a.meta.pinned ? 1 : 0;
    const bp = b.meta.pinned ? 1 : 0;
    if (ap !== bp) {
      return bp - ap;
    }
    switch (options.chatSortBy) {
      case 'created':
        return b.createdAt - a.createdAt;
      case 'alpha':
        return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
      case 'tags':
        return compareByTags(a, b);
      case 'updated':
      default:
        return b.lastUpdatedAt - a.lastUpdatedAt;
    }
  });
  return items;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type ComposerOpenView = 'pane' | 'editor';

function uriMatchesComposer(uri: vscode.Uri, composerId: string): boolean {
  return (
    uri.path === composerId ||
    uri.path.endsWith(`/${composerId}`) ||
    uri.toString().includes(composerId)
  );
}

function valueMatchesComposer(value: unknown, composerId: string): boolean {
  if (!value || typeof value !== 'object') {
    return false;
  }
  if ('scheme' in value && 'path' in value && typeof (value as vscode.Uri).toString === 'function') {
    return uriMatchesComposer(value as vscode.Uri, composerId);
  }
  const record = value as Record<string, unknown>;
  for (const key of ['uri', 'modified', 'original']) {
    if (valueMatchesComposer(record[key], composerId)) {
      return true;
    }
  }
  return false;
}

/** True when a composer editor tab is open. Pane selection does not count. */
function composerIdInEditorTab(composerId: string): boolean {
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (valueMatchesComposer(tab.input, composerId)) {
        return true;
      }
    }
  }
  const uri = vscode.window.activeTextEditor?.document.uri;
  return uri ? uriMatchesComposer(uri, composerId) : false;
}

async function isComposerSelectedInPane(composerId: string): Promise<boolean> {
  const workspaceId = resolveCurrentWorkspaceStorageId();
  const open = readOpenChatState(workspaceId);
  if (open.selectedComposerIds.includes(composerId) || open.lastFocusedComposerIds.includes(composerId)) {
    return true;
  }
  try {
    const selected = await vscode.commands.executeCommand<unknown>('composer.getOrderedSelectedComposerIds');
    if (Array.isArray(selected) && selected.includes(composerId)) {
      return true;
    }
  } catch {
    // command may not exist on this Cursor build
  }
  return false;
}

/**
 * Reopen an existing Composer/Agent chat in the agent pane or an editor tab.
 * Cursor's executeCommand often resolves without throwing on bad args, so we must
 * try known-good signatures and verify the chat actually opened in that view.
 */
export async function tryOpenComposer(
  composerId: string,
  view: ComposerOpenView = 'pane',
): Promise<{ ok: boolean; detail: string }> {
  const commands = await vscode.commands.getCommands(true);
  if (!commands.includes('composer.openComposer')) {
    return {
      ok: false,
      detail: 'composer.openComposer is not available on this Cursor build. Browse/tag still works.',
    };
  }

  // Verified on recent Cursor builds: (id, { view: 'pane' | 'editor' }).
  // Do NOT treat a bare `{ composerId }` object as success — it no-ops without throwing.
  const openAttempts: unknown[][] =
    view === 'editor'
      ? [
          [composerId, { view: 'editor', openInNewTab: true }],
          [composerId, { view: 'editor' }],
        ]
      : [
          [composerId, { view: 'pane' }],
          [composerId],
        ];

  for (const args of openAttempts) {
    try {
      await vscode.commands.executeCommand('composer.openComposer', ...args);
      if (view === 'pane' && commands.includes('composer.focusComposer')) {
        try {
          await vscode.commands.executeCommand('composer.focusComposer', composerId);
        } catch {
          // focus is best-effort after a pane open; skip it for editor opens
        }
      }
      await delay(200);
      const opened =
        view === 'editor'
          ? composerIdInEditorTab(composerId)
          : await isComposerSelectedInPane(composerId);
      if (opened) {
        return { ok: true, detail: `composer.openComposer ${JSON.stringify(args.slice(1))}` };
      }
    } catch {
      // try next signature
    }
  }

  const tried = view === 'editor' ? 'editor view' : 'pane view';
  return {
    ok: false,
    detail: `Could not open chat with composer.openComposer (${tried}). Browse/tag still works.`,
  };
}
