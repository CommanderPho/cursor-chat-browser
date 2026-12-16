# Changelog

All notable changes to the Cursor Chat Browser extension will be documented in this file.

## [Unreleased]

### Added

- Current-workspace scope includes the open workspace file, each root folder, and nested stores up to `cursorChatBrowser.workspaceScanDepth` (default 3). **Chat Browser: Rescan Workspace Chats** reloads that set
- **Open as Editor** on each chat card, separate from **Open** (agent pane)
- **Tags** on Chats Sort-by (untagged chats last; same tags keep newest-updated first)
- Group by Tag keeps the **Untagged** group last for every Group Sort-By

## [0.1.0] - 2026-12-15

### Added

- Chronological chat list with full titles (no truncation)
- Open-chat highlighting for the current workspace
- Pins, tags, notes, and archive via local sidecar metadata
- Title + conversation body search via Cursor FTS (`conversation-search.db`)
- Tag filters in the search box (`tag:name`, wildcards)
- Workspace scope toggle (current vs all workspaces)
- Group by None, Workspace, Folder, Tag, or Mode
- Sort by time updated, time created, or alphabetical
- List preview modes: Recent, Activity, Initial, or Hidden
