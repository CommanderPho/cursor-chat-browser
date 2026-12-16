---
name: Multi-root chat scope
overview: With “All workspaces” off, the chat list will include the open workspace file, each root folder, and Cursor workspace stores nested up to 3 levels under those roots. That set is computed once and reused until a rescan command or a workspace change.
todos:
  - id: scope-resolver
    content: Add cached related-workspace id resolver (workspace file + roots + depth-limited nested stores) and stop clearing the location cache on every list build
    status: completed
  - id: sql-filter
    content: Filter composer headers with workspaceId IN (...) when All workspaces is off; keep open-state on the active store only
    status: completed
  - id: rescan-command
    content: Add command-palette rescan, workspace-folder listener, and workspaceScanDepth setting (default 3)
    status: completed
  - id: docs
    content: Update README and changelog for the expanded current-workspace scope
    status: completed
isProject: false
---

# Multi-root workspace chat scope

With **All workspaces** unchecked, the list currently keeps a single `workspaceId`. [`resolveCurrentWorkspaceStorageId`](src/cursorData.ts) returns the first `workspaceStorage` path that matches either the `.code-workspace` file or any root, and [`listComposerHeaders`](src/cursorData.ts) filters with `WHERE workspaceId = ?`. In a multi-root window that drops chats stored on the other roots and on folders opened previously as their own windows. The list also rebuilds the location map on every refresh ([`buildChatList`](src/cursorData.ts) calls `clearWorkspaceLocationCache()`, and the sidebar refreshes every 4s).

## Scope rule

Reuse the existing `workspace.json` index (`loadWorkspaceLocations`). Do not walk the workspace tree on disk. Chats only exist for folders Cursor has already opened, and those paths are already in `%APPDATA%\Cursor\User\workspaceStorage`. A directory walk would mostly hit `node_modules` and would not find extra chats.

For the current window, include a stored location when its normalized path is:

- the open `.code-workspace` file, if there is one (exact match, even when that file sits outside the roots)
- one of `vscode.workspace.workspaceFolders` (exact match)
- under one of those roots, with at most `workspaceScanDepth` extra path segments (default **3**)

Depth is the number of segments below the root: `root/a` is 1, `root/a/b/c` is 3, `root/a/b/c/d` is excluded. Both folder stores and nested `.code-workspace` files count. Prefix checks require a path boundary so `C:/proj` does not match `C:/proj-extra`. On Windows, compare paths case-insensitively.

Same rule for a single-folder window: that folder plus stores up to the depth limit. An empty window (no file, no folders) stays unscoped, matching today’s “no workspace id” behavior.

Open/focused highlighting stays on the **active** store only: the `.code-workspace` entry when `workspaceFile` is set, otherwise the single folder’s entry. Sibling and subfolder stores contribute their chats, not their pane selection.

```mermaid
flowchart LR
  window[Open window]
  window --> file[code-workspace store]
  window --> roots[Root folder stores]
  roots --> nested["Nested stores depth 1 to 3"]
  file --> list[Chat list when All workspaces is off]
  roots --> list
  nested --> list
```

## Cache

Keep a module-level scope `{ signature, depth, activeId, ids }`.

- **Signature** is the workspace file path plus the sorted root paths. The 4s refresh and the existing Refresh command reuse this set and still re-query `composerHeaders`.
- **Recompute** when the signature changes or `cursorChatBrowser.workspaceScanDepth` changes. That recompute also reloads `workspace.json` files.
- **Command palette** `Chat Browser: Rescan Workspace Chats` (`cursorChatBrowser.rescanWorkspaces`) clears the scope cache and the location cache, then refreshes. Also add it beside Refresh in the view title menu, and to `activationEvents`.
- Listen for `vscode.workspace.onDidChangeWorkspaceFolders` so adding or removing a root recomputes immediately. A full window reload already drops the in-memory cache.

Stop calling `clearWorkspaceLocationCache()` at the start of every `buildChatList`. Labels refresh on rescan or workspace change.

## Query and UI

- Extend [`ListChatsOptions`](src/types.ts) with `workspaceIds: string[] | undefined` (`undefined` = unscoped).
- Change `listComposerHeaders` to `WHERE workspaceId IN (...)` when scoped. An open workspace whose set is empty returns no rows, instead of falling through to every chat.
- [`ChatBrowserViewProvider.refresh`](src/chatBrowserView.ts) passes that set. Status line keeps the active id and, when more than one store is included, adds the count (for example `· 4 workspace stores`).
- `isComposerSelectedInPane` keeps using the active id only.

## Settings and docs

- Setting `cursorChatBrowser.workspaceScanDepth` (number, default `3`, minimum `0`). `0` means the workspace file and the open roots only.
- One sentence in [README.md](README.md) and an Unreleased note in [CHANGELOG.md](CHANGELOG.md) describing the current-workspace scope.

## Files

- [src/cursorData.ts](src/cursorData.ts) — scope resolver, cache, SQL `IN` filter, active-id preference
- [src/types.ts](src/types.ts) — `workspaceIds` on list options
- [src/chatBrowserView.ts](src/chatBrowserView.ts) — pass scope, status count, depth-setting refresh
- [src/extension.ts](src/extension.ts) — rescan command and workspace-folder listener
- [package.json](package.json) — command, activation event, view menu, setting
