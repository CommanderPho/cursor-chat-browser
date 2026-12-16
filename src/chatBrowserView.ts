import * as vscode from 'vscode';
import { buildChatList, clearRelatedWorkspaceCache, resolveRelatedWorkspaceScope, tryOpenComposer, type ComposerOpenView } from './cursorData';
import { MetadataStore } from './metadataStore';
import type { ChatListItem, ChatSortBy, GroupByMode, GroupSortBy, ListChatsOptions, PreviewMode } from './types';

const CHAT_SORT_BY_OPTIONS: ChatSortBy[] = ['updated', 'created', 'alpha', 'tags'];
const GROUP_SORT_BY_OPTIONS: GroupSortBy[] = ['updated', 'created', 'alpha'];
const PREVIEW_MODE_OPTIONS: PreviewMode[] = ['activity', 'initial', 'recent', 'hidden'];

function readPreviewModeSetting(): PreviewMode {
  const raw = vscode.workspace.getConfiguration('cursorChatBrowser').get<string>('listPreview', 'recent');
  return PREVIEW_MODE_OPTIONS.includes(raw as PreviewMode) ? (raw as PreviewMode) : 'recent';
}

interface ViewFilters {
  query: string;
  pinnedOnly: boolean;
  openOnly: boolean;
  includeAllWorkspaces: boolean;
  includeDrafts: boolean;
  groupBy: GroupByMode;
  chatSortBy: ChatSortBy;
  groupSortBy: GroupSortBy;
  previewMode: PreviewMode;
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
    groupBy: 'workspace',
    chatSortBy: 'updated',
    groupSortBy: 'created',
    previewMode: 'recent',
  };
  private refreshTimer?: NodeJS.Timeout;
  private configSub?: vscode.Disposable;

  constructor(private readonly extensionUri: vscode.Uri, meta?: MetadataStore) {
    this.meta = meta ?? new MetadataStore();
    this.filters.previewMode = readPreviewModeSetting();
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
    this.configSub?.dispose();
    this.configSub = vscode.workspace.onDidChangeConfiguration((e) => {
      let changed = false;
      if (e.affectsConfiguration('cursorChatBrowser.workspaceScanDepth')) {
        clearRelatedWorkspaceCache();
        changed = true;
      }
      if (e.affectsConfiguration('cursorChatBrowser.listPreview')) {
        this.filters.previewMode = readPreviewModeSetting();
        changed = true;
      }
      if (changed) {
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
    this.configSub?.dispose();
  }

  refresh(): void {
    if (!this.view) {
      return;
    }
    const scope = resolveRelatedWorkspaceScope();
    const workspaceId = scope.activeId;
    const options: ListChatsOptions = {
      workspaceId,
      workspaceIds: scope.ids,
      includeAllWorkspaces: this.filters.includeAllWorkspaces,
      includeDrafts: this.filters.includeDrafts,
      includeArchived: false,
      includeSubagents: false,
      query: this.filters.query,
      pinnedOnly: this.filters.pinnedOnly,
      openOnly: this.filters.openOnly,
      chatSortBy: this.filters.chatSortBy,
      previewMode: this.filters.previewMode,
    };
    let chats: ChatListItem[] = [];
    let error: string | undefined;
    try {
      chats = buildChatList(options, this.meta.all);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    const relatedWorkspaceCount = options.includeAllWorkspaces ? 0 : (scope.ids?.length ?? 0);
    void this.view.webview.postMessage({
      type: 'state',
      workspaceId: workspaceId ?? null,
      relatedWorkspaceCount,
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
    groupBy?: string;
    chatSortBy?: string;
    groupSortBy?: string;
    previewMode?: string;
    view?: string;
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
      case 'setGroupBy': {
        const allowed: GroupByMode[] = ['none', 'workspace', 'folder', 'tag', 'mode'];
        const next = (msg.groupBy ?? 'none') as GroupByMode;
        this.filters.groupBy = allowed.includes(next) ? next : 'none';
        this.refresh();
        break;
      }
      case 'setChatSortBy': {
        const next = (msg.chatSortBy ?? 'updated') as ChatSortBy;
        this.filters.chatSortBy = CHAT_SORT_BY_OPTIONS.includes(next) ? next : 'updated';
        this.refresh();
        break;
      }
      case 'setGroupSortBy': {
        const next = (msg.groupSortBy ?? 'created') as GroupSortBy;
        this.filters.groupSortBy = GROUP_SORT_BY_OPTIONS.includes(next) ? next : 'created';
        this.refresh();
        break;
      }
      case 'setPreviewMode': {
        const next = (msg.previewMode ?? 'recent') as PreviewMode;
        this.filters.previewMode = PREVIEW_MODE_OPTIONS.includes(next) ? next : 'recent';
        await vscode.workspace
          .getConfiguration('cursorChatBrowser')
          .update('listPreview', this.filters.previewMode, vscode.ConfigurationTarget.Global);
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
          const view: ComposerOpenView = msg.view === 'editor' ? 'editor' : 'pane';
          await this.openChat(msg.composerId, view);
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

  private async openChat(composerId: string, view: ComposerOpenView = 'pane'): Promise<void> {
    this.meta.markOpened(composerId);
    const result = await tryOpenComposer(composerId, view);
    if (!result.ok) {
      const where = view === 'editor' ? 'as an editor' : 'in the agent pane';
      void vscode.window.showWarningMessage(`Chat Browser: could not open chat ${where}. ${result.detail}`);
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
    /* Group panes follow vscode-elements vscode-collapsible + GitLens webview-pane */
    .list { display: flex; flex-direction: column; gap: 6px; }
    .list:has(.group) { gap: 0; }
    .group {
      display: flex;
      flex-direction: column;
      gap: 0;
      background: var(--vscode-sideBar-background);
    }
    .group-header {
      box-sizing: border-box;
      display: flex;
      align-items: center;
      gap: 0;
      width: calc(100% + 16px);
      margin: 0 -8px;
      height: 22px;
      line-height: 22px;
      padding: 0 8px 0 4px;
      text-align: left;
      border: none;
      border-radius: 0;
      border-top: 1px solid var(--vscode-sideBarSectionHeader-border, rgba(127,127,127,0.35));
      background: var(--vscode-sideBarSectionHeader-background, rgba(127,127,127,0.12));
      color: var(--vscode-sideBarSectionHeader-foreground, var(--vscode-sideBarTitle-foreground, var(--vscode-foreground)));
      font-family: var(--vscode-font-family);
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
      user-select: none;
    }
    .group:first-child .group-header { border-top-color: transparent; }
    .group-header:hover {
      background: var(--vscode-list-hoverBackground, rgba(127,127,127,0.16));
    }
    .group-header:focus {
      outline: 1px solid var(--vscode-focusBorder, var(--open));
      outline-offset: -1px;
    }
    .group-chevron {
      color: var(--vscode-icon-foreground, inherit);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 16px;
      width: 16px;
      height: 16px;
      margin: 0 3px 0 2px;
      font-size: 14px;
      line-height: 1;
      transform: rotate(0deg);
      transition: transform 100ms linear;
    }
    .group:not(.collapsed) .group-chevron { transform: rotate(90deg); }
    .group-label {
      min-width: 0;
      flex: 1 1 auto;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .group-count {
      flex: 0 0 auto;
      margin-left: 10px;
      font-weight: 400;
      font-variant-numeric: tabular-nums;
      opacity: 0.6;
    }
    .group-body {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 6px 0 10px 20px;
    }
    .group.collapsed .group-body { display: none; }
    .chat {
      border: 1px solid var(--vscode-widget-border, rgba(127,127,127,0.3));
      border-radius: var(--radius);
      padding: 8px;
      background: var(--vscode-editor-background);
      cursor: pointer;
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
    .preview {
      display: flex;
      flex-direction: column;
      gap: 3px;
      margin-top: 4px;
      margin-bottom: 2px;
    }
    .preview-line {
      white-space: normal;
      overflow-wrap: anywhere;
      line-height: 1.35;
    }
    .preview-user {
      font-size: 12px;
      opacity: 0.92;
      font-family: var(--vscode-font-family);
    }
    .preview-agent {
      font-size: 10px;
      opacity: 0.72;
      font-family: var(--vscode-editor-font-family, Consolas, 'Courier New', monospace);
      letter-spacing: 0.01em;
    }
    .badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
    .badge {
      font-size: 10px;
      font-weight: 500;
      padding: 0 6px;
      line-height: 16px;
      border-radius: 999px;
      border: none;
      background: color-mix(in srgb, var(--vscode-badge-background) 65%, transparent);
      color: var(--vscode-descriptionForeground, var(--vscode-badge-foreground));
      opacity: 0.9;
      pointer-events: none;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      margin-top: 8px;
      padding-top: 7px;
      border-top: 1px solid var(--vscode-widget-border, rgba(127,127,127,0.28));
    }
    button {
      font-size: 11px;
      font-weight: 500;
      padding: 3px 10px;
      min-height: 22px;
      border-radius: 2px;
      border: 1px solid var(--vscode-button-border, rgba(127,127,127,0.45));
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
      cursor: pointer;
      box-shadow: inset 0 -1px 0 rgba(0, 0, 0, 0.18);
    }
    button:hover {
      background: var(--vscode-button-secondaryHoverBackground, var(--vscode-button-secondaryBackground));
      filter: brightness(1.1);
    }
    .actions button[data-act="open"] {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border-color: var(--vscode-button-border, transparent);
      box-shadow: none;
    }
    .actions button[data-act="open"]:hover {
      background: var(--vscode-button-hoverBackground, var(--vscode-button-background));
      filter: none;
    }
    .empty, .error { opacity: 0.8; padding: 12px 4px; }
    .error { color: var(--vscode-errorForeground); }
  </style>
</head>
<body>
  <div class="toolbar">
    <input id="search" type="search" placeholder="Search titles + contents… (tag:name or tag:a-*-wild)" />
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
          <option value="tags">Tags</option>
        </select>
      </label>
      <label id="groupSortRow" style="display:none">Group Sort-By
        <select id="groupSortBy">
          <option value="created">Time Created</option>
          <option value="updated">Time Updated</option>
          <option value="alpha">Alphabetical</option>
        </select>
      </label>
      <label>Preview
        <select id="previewMode">
          <option value="recent">Recent text</option>
          <option value="initial">Initial prompt</option>
          <option value="activity">Activity summary</option>
          <option value="hidden">Hidden</option>
        </select>
      </label>
    </div>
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
        const untagged = tags.length === 0;
        const label = untagged ? 'Untagged' : tags[0];
        return { key: 'tag:' + label.toLowerCase(), label, untagged };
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
        if (!map.has(info.key)) map.set(info.key, { label: info.label, items: [], untagged: !!info.untagged });
        else if (info.untagged) map.get(info.key).untagged = true;
        map.get(info.key).items.push(c);
      }
      const groups = Array.from(map.values());
      groups.sort((a, b) => {
        if (groupBy === 'tag' && a.untagged !== b.untagged) {
          return a.untagged ? 1 : -1;
        }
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

    function renderPreview(c) {
      const parts = c.listSummaryParts;
      if (parts && parts.length) {
        return (
          '<div class="preview">' +
            parts.map((p) =>
              '<div class="preview-line preview-' + (p.role === 'agent' ? 'agent' : 'user') + '">' +
                escapeHtml(p.text) +
              '</div>'
            ).join('') +
          '</div>'
        );
      }
      if (c.listSummary) {
        return '<div class="subtitle">' + escapeHtml(c.listSummary) + '</div>';
      }
      return '';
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
          renderPreview(c) +
          (c.searchSnippet ? '<div class="snippet">' + escapeHtml(c.searchSnippet) + '</div>' : '') +
          ((c.meta && c.meta.note) ? '<div class="note">' + escapeHtml(c.meta.note) + '</div>' : '') +
          '<div class="subtitle">' + escapeHtml(fmtTime(c.lastUpdatedAt)) + '</div>' +
          '<div class="badges">' + badges + '</div>' +
          '<div class="actions">' +
            '<button data-act="open" type="button">Open</button>' +
            '<button data-act="open-editor" type="button">Open as Editor</button>' +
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
      const previewMode = f.previewMode || 'recent';
      searchEl.value = f.query || '';
      document.getElementById('pinnedOnly').checked = !!f.pinnedOnly;
      document.getElementById('openOnly').checked = !!f.openOnly;
      document.getElementById('allWs').checked = !!f.includeAllWorkspaces;
      document.getElementById('drafts').checked = !!f.includeDrafts;
      document.getElementById('groupBy').value = groupBy;
      document.getElementById('chatSortBy').value = chatSortBy;
      document.getElementById('groupSortBy').value = groupSortBy;
      document.getElementById('previewMode').value = previewMode;
      document.getElementById('groupSortRow').style.display = groupBy === 'none' ? 'none' : '';

      metaEl.textContent = (state.error ? '' : (chats.length + ' chats'))
        + (state.workspaceId ? (' · ws ' + state.workspaceId.slice(0, 8)) : ' · no workspace id')
        + (state.relatedWorkspaceCount > 1 ? (' · ' + state.relatedWorkspaceCount + ' workspace stores') : '')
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
            '<button class="group-header" type="button" data-act="toggle-group" aria-expanded="' + (collapsed ? 'false' : 'true') + '" title="' + escapeAttr(g.label) + '">' +
              '<span class="group-chevron" aria-hidden="true">▸</span>' +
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
    document.getElementById('previewMode').addEventListener('change', (e) => post('setPreviewMode', { previewMode: e.target.value }));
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
        if (act === 'open') post('openChat', { composerId: id, view: 'pane' });
        if (act === 'open-editor') post('openChat', { composerId: id, view: 'editor' });
        if (act === 'pin') post('togglePin', { composerId: id });
        if (act === 'tags') post('editTags', { composerId: id });
        if (act === 'note') post('editNote', { composerId: id });
        if (act === 'archive') post('toggleArchived', { composerId: id });
        e.stopPropagation();
        return;
      }
      post('openChat', { composerId: id, view: 'pane' });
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
