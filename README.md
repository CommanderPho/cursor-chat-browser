# Cursor Chat Browser

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Chronological full-title Cursor chat browser (sidebar) with:

- Full titles (no truncation like the built-in Chat History popover)
- Highlight for chats that appear open in the current workspace
- Pins, tags, notes, archive (sidecar metadata — does **not** write Cursor’s DB)
- Search across **titles + conversation contents** via Cursor’s `conversation-search.db` FTS index; filter tags with `tag:name` or `tag:a-*-wild` in the same box
- Default scope: **current workspace**, including the open workspace file, each root folder, and nested Cursor stores up to `cursorChatBrowser.workspaceScanDepth` levels (default 3; rescan with **Chat Browser: Rescan Workspace Chats**); toggle “All workspaces” for every chat
- Group by **None**, **Workspace** (default), **Folder** (parent dir), **Tag**, or **Mode**
- **Chats Sort-by** (Time Updated / Time Created / Alphabetical / Tags; default Time Updated); **Group Sort-By** when grouped (default Time Created)
- **Preview** under each title: Recent text (default; user vs agent styled), Activity summary, Initial prompt, or Hidden (persisted as `cursorChatBrowser.listPreview`)

> Cursor-only. Relies on undocumented local SQLite layout and optional composer commands.

## Install / run

1. Open this folder in Cursor: `C:\Users\pho\repos\VSCode Extensions\cursor-chat-browser`
2. `npm install`
3. `npm run compile`
4. Press **F5** (Run Extension) — opens an Extension Development Host
5. Click the **Chat Browser** Activity Bar icon

Optional VSIX: `npm run package` then install the `.vsix` into Cursor.

## Companion Cursor plugin

Sources live in [`plugin/`](plugin/) (Cursor plugin `cursor-chat-browser-plugin`).

Install into Cursor’s local plugin folder (required for discovery; outward symlinks are skipped):

```bash
npm run sync-plugin
```

Then reload the window. That copies `plugin/` → `~/.cursor/plugins/local/cursor-chat-browser-plugin/`.

## Data sources (read-only)

| Source | Path | Use |
|--------|------|-----|
| Chat headers | `%APPDATA%\Cursor\User\globalStorage\state.vscdb` → `composerHeaders` | List / chronology / titles |
| Content search | `%APPDATA%\Cursor\User\globalStorage\conversation-search.db` → `conversation_fts` | Title + body FTS; Initial/Recent preview substrings |
| Open / Cursor pins | `%APPDATA%\Cursor\User\workspaceStorage\<id>\state.vscdb` → `composer.composerData`, `cursor/pinnedComposers` | Open highlight (heuristic) |
| Extension metadata | `~/.cursor/chat-browser/metadata.json` | Pins, tags, notes, archived |

Open highlighting uses `selectedComposerIds` / `lastFocusedComposerIds` (best-effort; can be stale after close).

**Open** (button or card click) uses undocumented `composer.openComposer` with `(composerId, { view: 'pane' })` and verifies the chat is selected in the agent pane. **Open as Editor** uses `(composerId, { view: 'editor', openInNewTab: true })` and verifies an editor tab. If those fail on your Cursor build, browse/tag/search still work.

## Privacy / safety

- Never writes to Cursor’s `state.vscdb`
- Opens DBs read-only via `node:sqlite`
- Metadata is local JSON only
