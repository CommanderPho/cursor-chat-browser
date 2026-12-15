import * as vscode from 'vscode';
import { buildChatList, resolveCurrentWorkspaceStorageId, tryOpenComposer } from './cursorData';
import { MetadataStore } from './metadataStore';
import type { ChatListItem, ChatSortBy, GroupByMode, GroupSortBy, ListChatsOptions } from './types';

const SORT_BY_OPTIONS: ChatSortBy[] = ['updated', 'created', 'alpha'];

interface ViewFilters {
  query: string;
  pinnedOnly: boolean;
  openOnly: boolean;
  includeAllWorkspaces: boolean;
  includeDrafts: boolean;
  tagFilter: string;
  groupBy: GroupByMode;
  chatSortBy: ChatSortBy;
  groupSortBy: GroupSortBy;
}

export class ChatBrowserViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'cursorChatBrowser.chats';

  private view?: vscode.WebviewView;
  private readonly meta: MetadataStore;
  private filters: ViewFilters = {
    query: '',
    pinnedOnly: false,
    openOnly: false,
    includeAllWorkspaces: false,
    includeDrafts: false,
    tagFilter: '',
    groupBy: 'workspace',
    chatSortBy: 'updated',
    groupSortBy: 'created',
  };
  private refreshTimer?: NodeJS.Timeout;

  constructor(private readonly extensionUri: vscode.Uri, meta?: MetadataStore) {
    this.meta = meta ?? new MetadataStore();
  }

  resolveWebviewView(webviewView: vscode.WebviewView, _context: vscode.WebviewViewResolveContext, _token: vscode.CancellationToken): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri],
    };
    webviewView.webview.html = this.getHtml(webviewView.webview);
    webviewView.webview.onDidReceiveMessage(async (msg) => {
      await this.onMessage(msg);
    });
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        this.refresh();
      }
    });
    this.refresh();
    this.startAutoRefresh();
  }

  dispose(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
    }
  }

  refresh(): void {
    if (!this.view) {
      return;
    }
    const workspaceId = resolveCurrentWorkspaceStorageId();
    const options: ListChatsOptions = {
      workspaceId,
      includeAllWorkspaces: this.filters.includeAllWorkspaces,
      includeDrafts: this.filters.includeDrafts,
      includeArchived: false,
      includeSubagents: false,
      query: this.filters.query,
      pinnedOnly: this.filters.pinnedOnly,
      openOnly: this.filters.openOnly,
      tagFilter: this.filters.tagFilter || undefined,
      chatSortBy: this.filters.chatSortBy,
    };
    let chats: ChatListItem[] = [];
    let error: string | undefined;
    try {
      chats = buildChatList(options, this.meta.all);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    void this.view.webview.postMessage({
      type: 'state',
      workspaceId: workspaceId ?? null,
      filters: this.filters,
      chats,
      error,
      openConfidence: 'heuristic (selectedComposerIds / lastFocusedComposerIds)',
    });
  }

  toggleAllWorkspaces(): void {
    this.filters.includeAllWorkspaces = !this.filters.includeAllWorkspaces;
    this.refresh();
  }

  private startAutoRefresh(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
    }
    this.refreshTimer = setInterval(() => {
      if (this.view?.visible) {
        this.refresh();
      }
    }, 4000);
  }

  private async onMessage(msg: {
    type?: string;
    composerId?: string;
    query?: string;
    tags?: string;
    note?: string;
    value?: boolean;
    tagFilter?: string;
    groupBy?: string;
    chatSortBy?: string;
    groupSortBy?: string;
  }): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this.refresh();
        break;
      case 'refresh':
        this.refresh();
        break;
      case 'search':
        this.filters.query = msg.query ?? '';
        this.refresh();
        break;
      case 'setPinnedOnly':
        this.filters.pinnedOnly = Boolean(msg.value);
        this.refresh();
        break;
      case 'setOpenOnly':
        this.filters.openOnly = Boolean(msg.value);
        this.refresh();
        break;
      case 'setIncludeAllWorkspaces':
        this.filters.includeAllWorkspaces = Boolean(msg.value);
        this.refresh();
        break;
      case 'setIncludeDrafts':
        this.filters.includeDrafts = Boolean(msg.value);
        this.refresh();
        break;
      case 'setTagFilter':
        this.filters.tagFilter = msg.tagFilter ?? '';
        this.refresh();
        break;
      case 'setGroupBy': {
        const allowed: GroupByMode[] = ['none', 'workspace', 'folder', 'tag', 'mode'];
        const next = (msg.groupBy ?? 'none') as GroupByMode;
        this.filters.groupBy = allowed.includes(next) ? next : 'none';
        this.refresh();
        break;
      }
      case 'setChatSortBy': {
        const next = (msg.chatSortBy ?? 'updated') as ChatSortBy;
        this.filters.chatSortBy = SORT_BY_OPTIONS.includes(next) ? next : 'updated';
        this.refresh();
        break;
      }
      case 'setGroupSortBy': {
        const next = (msg.groupSortBy ?? 'created') as GroupSortBy;
        this.filters.groupSortBy = SORT_BY_OPTIONS.includes(next) ? next : 'created';
        this.refresh();
        break;
      }
      case 'togglePin':
        if (msg.composerId) {
          this.meta.togglePin(msg.composerId);
          this.refresh();
        }
        break;
      case 'toggleArchived':
        if (msg.composerId) {
          this.meta.toggleArchived(msg.composerId);
          this.refresh();
        }
        break;
      case 'editTags':
        if (msg.composerId) {
          await this.promptTags(msg.composerId);
        }
        break;
      case 'editNote':
        if (msg.composerId) {
          await this.promptNote(msg.composerId);
        }
        break;
      case 'openChat':
        if (msg.composerId) {
          await this.openChat(msg.composerId);
        }
        break;
      default:
        break;
    }
  }

  private async promptTags(composerId: string): Promise<void> {
    const current = this.meta.get(composerId);
    const value = await vscode.window.showInputBox({
      title: 'Edit tags',
      prompt: 'Comma-separated tags',
      value: (current.tags ?? []).join(', '),
    });
    if (value === undefined) {
      return;
    }
    const tags = value.split(/[,;\s]+/).filter(Boolean);
    this.meta.setTags(composerId, tags);
    this.refresh();
  }

  private async promptNote(composerId: string): Promise<void> {
    const current = this.meta.get(composerId);
    const value = await vscode.window.showInputBox({
      title: 'Edit note',
      prompt: 'Short note (max ~280 chars)',
      value: current.note ?? '',
    });
    if (value === undefined) {
      return;
    }
    this.meta.update(composerId, { note: value.slice(0, 280) });
    this.refresh();
  }

  private async openChat(composerId: string): Promise<void> {
    this.meta.markOpened(composerId);
    const result = await tryOpenComposer(composerId);
    if (!result.ok) {
      void vscode.window.showWarningMessage(`Chat Browser: could not open chat. ${result.detail}`);
    }
    this.refresh();
  }

  private getHtml(webview: vscode.Webview): string {
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src ${webview.cspSource} 'unsafe-inline'`,
    ].join('; ');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Chat Browser</title>
  <style>
    :root {
      --gap: 8px;
      --radius: 6px;
      --open: var(--vscode-focusBorder, #3794ff);
    }
    body {
      margin: 0;
      padding: 8px;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: var(--vscode-sideBar-background);
    }
    .toolbar { display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px; }
    input[type="search"], input[type="text"] {
      width: 100%;
      box-sizing: border-box;
      padding: 6px 8px;
      border-radius: var(--radius);
      border: 1px solid var(--vscode-input-border, transparent);
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
    }
    .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    label { display: inline-flex; gap: 4px; align-items: center; font-size: 11px; opacity: 0.9; }
    select {
      font-size: 11px;
      padding: 2px 6px;
      border-radius: 4px;
      border: 1px solid var(--vscode-dropdown-border, var(--vscode-input-border, transparent));
      background: var(--vscode-dropdown-background, var(--vscode-input-background));
      color: var(--vscode-dropdown-foreground, var(--vscode-input-foreground));
    }
    .meta {
      font-size: 11px;
      opacity: 0.75;
      margin-bottom: 6px;
    }
    .list { display: flex; flex-direction: column; gap: 6px; }
    .list:has(.group) { gap: 12px; }
    .group { display: flex; flex-direction: column; gap: 0; }
    .group-header {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      text-align: left;
      padding: 6px 8px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.01em;
      border-radius: var(--radius);
      border: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-widget-border, rgba(127,127,127,0.25)));
      background: var(--vscode-sideBarSectionHeader-background, rgba(127,127,127,0.14));
      color: var(--vscode-sideBarSectionHeader-foreground, var(--vscode-foreground));
      cursor: pointer;
      opacity: 1;
    }
    .group-header:hover {
      background: var(--vscode-list-hoverBackground, rgba(127,127,127,0.2));
    }
    .group-header:focus-visible {
      outline: 1px solid var(--open);
      outline-offset: 1px;
    }
    .group-chevron {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 16px;
      width: 16px;
      height: 16px;
      font-size: 12px;
      line-height: 1;
      opacity: 0.95;
      transform: rotate(0deg);
      transition: transform 120ms ease;
    }
    .group.collapsed .group-chevron { transform: rotate(-90deg); }
    .group.collapsed .group-header {
      opacity: 0.88;
      border-style: dashed;
    }
    .group-label {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .group-count {
      flex: 0 0 auto;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      opacity: 0.75;
      margin-left: auto;
      padding: 0 6px;
      border-radius: 999px;
      background: var(--vscode-badge-background, rgba(127,127,127,0.25));
      color: var(--vscode-badge-foreground, inherit);
      font-size: 10px;
      line-height: 1.6;
    }
    .group-body {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin: 6px 0 2px 10px;
      padding: 0 0 2px 10px;
      border-left: 2px solid var(--vscode-widget-border, rgba(127,127,127,0.35));
    }
    .group.collapsed .group-body { display: none; }
    .chat {
      border: 1px solid var(--vscode-widget-border, rgba(127,127,127,0.3));
      border-radius: var(--radius);
      padding: 8px;
      background: var(--vscode-editor-background);
      cursor: pointer;
    }
    .group-body .chat {
      background: color-mix(in srgb, var(--vscode-editor-background) 92%, var(--vscode-sideBar-background));
    }
    .chat.open {
      border-color: var(--open);
      box-shadow: inset 3px 0 0 var(--open);
    }
    .chat.focused { background: color-mix(in srgb, var(--open) 12%, transparent); }
    .title {
      font-weight: 600;
      white-space: normal;
      overflow-wrap: anywhere;
      line-height: 1.35;
      margin-bottom: 4px;
    }
    .subtitle, .snippet, .note {
      font-size: 11px;
      opacity: 0.8;
      white-space: normal;
      overflow-wrap: anywhere;
      margin-top: 2px;
    }
    .snippet { opacity: 0.7; font-style: italic; }
    .badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
    .badge {
      font-size: 10px;
      padding: 1px 6px;
      border-radius: 999px;
      background: var(--vscode-badge-background);
      color: var(--vscode-badge-foreground);
    }
    .actions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
    button {
      font-size: 11px;
      padding: 2px 8px;
      border-radius: 4px;
      border: 1px solid var(--vscode-button-border, transparent);
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
      cursor: pointer;
    }
    button:hover { filter: brightness(1.08); }
    .empty, .error { opacity: 0.8; padding: 12px 4px; }
    .error { color: var(--vscode-errorForeground); }
  </style>
</head>
<body>
  <div class="toolbar">
    <input id="search" type="search" placeholder="Search titles + contents…" />
    <div class="row">
      <label><input id="pinnedOnly" type="checkbox" /> Pinned</label>
      <label><input id="openOnly" type="checkbox" /> Open</label>
      <label><input id="allWs" type="checkbox" /> All workspaces</label>
      <label><input id="drafts" type="checkbox" /> Drafts</label>
    </div>
    <div class="row">
      <label>Group by
        <select id="groupBy">
          <option value="none">None</option>
          <option value="workspace">Workspace</option>
          <option value="folder">Folder</option>
          <option value="tag">Tag</option>
          <option value="mode">Mode</option>
        </select>
      </label>
      <label>Chats Sort-by
        <select id="chatSortBy">
          <option value="updated">Time Updated</option>
          <option value="created">Time Created</option>
          <option value="alpha">Alphabetical</option>
        </select>
      </label>
      <label id="groupSortRow" style="display:none">Group Sort-By
        <select id="groupSortBy">
          <option value="created">Time Created</option>
          <option value="updated">Time Updated</option>
          <option value="alpha">Alphabetical</option>
        </select>
      </label>
    </div>
    <input id="tagFilter" type="text" placeholder="Filter by tag…" />
    <div class="row">
      <button id="refreshBtn" type="button">Refresh</button>
    </div>
  </div>
  <div id="meta" class="meta"></div>
  <div id="list" class="list"></div>
  <script>
    const vscode = acquireVsCodeApi();
    const searchEl = document.getElementById('search');
    const listEl = document.getElementById('list');
    const metaEl = document.getElementById('meta');
    const collapsedGroups = new Set();
    let searchTimer;

    function post(type, payload = {}) {
      vscode.postMessage({ type, ...payload });
    }

    function fmtTime(ms) {
      if (!ms) return '';
      try { return new Date(ms).toLocaleString(); } catch { return String(ms); }
    }

    function groupInfoFor(chat, groupBy) {
      if (groupBy === 'workspace') {
        const label = chat.workspaceLabel || (chat.workspaceId ? ('Workspace ' + String(chat.workspaceId).slice(0, 8)) : 'No workspace');
        return { key: 'ws:' + (chat.workspaceId || label), label };
      }
      if (groupBy === 'folder') {
        const label = chat.folderLabel || 'Unknown folder';
        return { key: 'folder:' + label, label };
      }
      if (groupBy === 'tag') {
        const tags = (chat.meta && chat.meta.tags) || [];
        const label = tags.length ? tags[0] : 'Untagged';
        return { key: 'tag:' + label.toLowerCase(), label };
      }
      if (groupBy === 'mode') {
        const label = chat.unifiedMode || 'Unknown mode';
        return { key: 'mode:' + label.toLowerCase(), label };
      }
      return { key: '', label: '' };
    }

    function groupMaxTime(items, field) {
      let max = 0;
      for (const c of items) {
        const v = Number(c[field] || 0);
        if (v > max) max = v;
      }
      return max;
    }

    function partitionGroups(chats, groupBy, groupSortBy) {
      if (!groupBy || groupBy === 'none') {
        return null;
      }
      const map = new Map();
      for (const c of chats) {
        const info = groupInfoFor(c, groupBy);
        if (!map.has(info.key)) map.set(info.key, { label: info.label, items: [] });
        map.get(info.key).items.push(c);
      }
      const groups = Array.from(map.values());
      groups.sort((a, b) => {
        if (groupSortBy === 'alpha') {
          return a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
        }
        if (groupSortBy === 'updated') {
          return groupMaxTime(b.items, 'lastUpdatedAt') - groupMaxTime(a.items, 'lastUpdatedAt');
        }
        // created (default)
        return groupMaxTime(b.items, 'createdAt') - groupMaxTime(a.items, 'createdAt');
      });
      return groups;
    }

    function renderChatCard(c) {
      const tags = ((c.meta && c.meta.tags) || []).map((t) => '<span class="badge">#' + escapeHtml(t) + '</span>').join('');
      const badges = [
        c.isOpen ? '<span class="badge">open</span>' : '',
        c.isFocused ? '<span class="badge">focused</span>' : '',
        (c.meta && c.meta.pinned) ? '<span class="badge">pinned</span>' : '',
        c.cursorPinned ? '<span class="badge">cursor-pin</span>' : '',
        c.unifiedMode ? '<span class="badge">' + escapeHtml(c.unifiedMode) + '</span>' : '',
        tags
      ].join('');
      return (
        '<article class="chat' + (c.isOpen ? ' open' : '') + (c.isFocused ? ' focused' : '') + '" data-id="' + escapeAttr(c.composerId) + '">' +
          '<div class="title">' + escapeHtml(c.name || '(untitled)') + '</div>' +
          (c.subtitle ? '<div class="subtitle">' + escapeHtml(c.subtitle) + '</div>' : '') +
          (c.searchSnippet ? '<div class="snippet">' + escapeHtml(c.searchSnippet) + '</div>' : '') +
          ((c.meta && c.meta.note) ? '<div class="note">' + escapeHtml(c.meta.note) + '</div>' : '') +
          '<div class="subtitle">' + escapeHtml(fmtTime(c.lastUpdatedAt)) + '</div>' +
          '<div class="badges">' + badges + '</div>' +
          '<div class="actions">' +
            '<button data-act="open" type="button">Open</button>' +
            '<button data-act="pin" type="button">Pin</button>' +
            '<button data-act="tags" type="button">Tags</button>' +
            '<button data-act="note" type="button">Note</button>' +
            '<button data-act="archive" type="button">Archive</button>' +
          '</div>' +
        '</article>'
      );
    }

    function render(state) {
      const chats = state.chats || [];
      const f = state.filters || {};
      const groupBy = f.groupBy || 'none';
      const chatSortBy = f.chatSortBy || 'updated';
      const groupSortBy = f.groupSortBy || 'created';
      searchEl.value = f.query || '';
      document.getElementById('pinnedOnly').checked = !!f.pinnedOnly;
      document.getElementById('openOnly').checked = !!f.openOnly;
      document.getElementById('allWs').checked = !!f.includeAllWorkspaces;
      document.getElementById('drafts').checked = !!f.includeDrafts;
      document.getElementById('groupBy').value = groupBy;
      document.getElementById('chatSortBy').value = chatSortBy;
      document.getElementById('groupSortBy').value = groupSortBy;
      document.getElementById('groupSortRow').style.display = groupBy === 'none' ? 'none' : '';
      document.getElementById('tagFilter').value = f.tagFilter || '';

      metaEl.textContent = (state.error ? '' : (chats.length + ' chats'))
        + (state.workspaceId ? (' · ws ' + state.workspaceId.slice(0, 8)) : ' · no workspace id')
        + (groupBy !== 'none' ? (' · by ' + groupBy) : '')
        + ' · open: ' + (state.openConfidence || 'unknown');

      if (state.error) {
        listEl.innerHTML = '<div class="error">' + escapeHtml(state.error) + '</div>';
        return;
      }
      if (!chats.length) {
        listEl.innerHTML = '<div class="empty">No chats match.</div>';
        return;
      }

      const groups = partitionGroups(chats, groupBy, groupSortBy);
      if (!groups) {
        listEl.innerHTML = chats.map(renderChatCard).join('');
        return;
      }

      listEl.innerHTML = groups.map((g) => {
        const collapsed = collapsedGroups.has(g.label);
        return (
          '<section class="group' + (collapsed ? ' collapsed' : '') + '" data-group="' + escapeAttr(g.label) + '">' +
            '<button class="group-header" type="button" data-act="toggle-group" aria-expanded="' + (collapsed ? 'false' : 'true') + '">' +
              '<span class="group-chevron" aria-hidden="true">▾</span>' +
              '<span class="group-label">' + escapeHtml(g.label) + '</span>' +
              '<span class="group-count">' + g.items.length + '</span>' +
            '</button>' +
            '<div class="group-body">' + g.items.map(renderChatCard).join('') + '</div>' +
          '</section>'
        );
      }).join('');
    }

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, (ch) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    }
    function escapeAttr(s) {
      return escapeHtml(s).replace(/\\n/g, '');
    }

    searchEl.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => post('search', { query: searchEl.value }), 200);
    });
    document.getElementById('pinnedOnly').addEventListener('change', (e) => post('setPinnedOnly', { value: e.target.checked }));
    document.getElementById('openOnly').addEventListener('change', (e) => post('setOpenOnly', { value: e.target.checked }));
    document.getElementById('allWs').addEventListener('change', (e) => post('setIncludeAllWorkspaces', { value: e.target.checked }));
    document.getElementById('drafts').addEventListener('change', (e) => post('setIncludeDrafts', { value: e.target.checked }));
    document.getElementById('groupBy').addEventListener('change', (e) => {
      collapsedGroups.clear();
      post('setGroupBy', { groupBy: e.target.value });
    });
    document.getElementById('chatSortBy').addEventListener('change', (e) => post('setChatSortBy', { chatSortBy: e.target.value }));
    document.getElementById('groupSortBy').addEventListener('change', (e) => post('setGroupSortBy', { groupSortBy: e.target.value }));
    document.getElementById('tagFilter').addEventListener('change', (e) => post('setTagFilter', { tagFilter: e.target.value.trim() }));
    document.getElementById('refreshBtn').addEventListener('click', () => post('refresh'));

    listEl.addEventListener('click', (e) => {
      const groupBtn = e.target.closest('button[data-act="toggle-group"]');
      if (groupBtn) {
        const section = groupBtn.closest('.group');
        if (!section) return;
        const label = section.getAttribute('data-group') || '';
        if (collapsedGroups.has(label)) collapsedGroups.delete(label);
        else collapsedGroups.add(label);
        const nowCollapsed = section.classList.toggle('collapsed');
        groupBtn.setAttribute('aria-expanded', nowCollapsed ? 'false' : 'true');
        e.stopPropagation();
        return;
      }
      const btn = e.target.closest('button[data-act]');
      const card = e.target.closest('.chat');
      if (!card) return;
      const id = card.getAttribute('data-id');
      if (btn) {
        const act = btn.getAttribute('data-act');
        if (act === 'open') post('openChat', { composerId: id });
        if (act === 'pin') post('togglePin', { composerId: id });
        if (act === 'tags') post('editTags', { composerId: id });
        if (act === 'note') post('editNote', { composerId: id });
        if (act === 'archive') post('toggleArchived', { composerId: id });
        e.stopPropagation();
        return;
      }
      post('openChat', { composerId: id });
    });

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg && msg.type === 'state') render(msg);
    });

    post('ready');
  </script>
</body>
</html>`;
  }
}
