---
name: Chat list preview
overview: Add a persisted Preview control that replaces the Cursor “files read/edited” subtitle with activity summary, initial prompt, recent text, or none—pulling prompt/recent text from conversation-search FTS bodies in a batched, truncated read.
todos:
  - id: types-preview
    content: Add PreviewMode, ListChatsOptions.previewMode, ChatListItem.listSummary
    status: completed
  - id: fts-batch
    content: Implement batched FTS head/tail loader + listSummary assignment in buildChatList
    status: completed
  - id: ui-setting
    content: Toolbar Preview select, config contribute, persist + render listSummary
    status: completed
isProject: false
---

# Chat list preview customization

## Context

The second line on each card is Cursor’s precomputed `subtitle` (e.g. “Read … / Edited …”), copied in [`parseHeaderValue`](src/cursorData.ts) and rendered in [`renderChatCard`](src/chatBrowserView.ts). The extension does not build that string.

Conversation text for alternatives lives in `%APPDATA%\Cursor\User\globalStorage\conversation-search.db` → `conversation_fts.body` (plain concatenated transcript). Samples show the **head is usually the initial user prompt**; there are **no reliable role delimiters**, so “recent messages” will be a **tail text preview**. Some rows have empty `body` — fall back to Cursor `subtitle`.

## UX

Add a toolbar select next to the existing Group/Sort controls:

- **Preview**: `Activity summary` | `Initial prompt` | `Recent text` | `Hidden`
- Default: `Activity summary` (current behavior)
- Persist via new VS Code setting `cursorChatBrowser.listPreview` ([`package.json`](package.json) `contributes.configuration`) so it survives reload
- When search is active, keep showing the existing italic `searchSnippet` line; Preview only replaces the activity/summary line

## Data flow

```mermaid
flowchart LR
  headers[composerHeaders]
  fts[conversation_fts.body]
  build[buildChatList]
  ui[renderChatCard]
  headers --> build
  fts -->|"batch substr head/tail when needed"| build
  build -->|"listSummary"| ui
```

## Implementation

### 1. Types — [`src/types.ts`](src/types.ts)

- Add `PreviewMode = 'activity' | 'initial' | 'recent' | 'hidden'`
- Add `previewMode` to `ListChatsOptions`
- Add `listSummary?: string` on `ChatListItem` (what the card shows under the title)

### 2. Batch FTS previews — [`src/cursorData.ts`](src/cursorData.ts)

- Add `loadConversationPreviews(ids: string[]): Map<id, { head: string; tail: string }>`
  - Skip if `ids` empty or DB missing
  - One query joining `conversations` ↔ `conversation_fts`, `WHERE c.id IN (...)`
  - Select only `substr(body, 1, ~240)` and a tail `substr` (not full bodies) for performance with large “All workspaces” lists
- Helpers: `collapseWs`, truncate with ellipsis; for `initial`, prefer first `<user_query>…</user_query>` when present near the start, else `head`; for `recent`, use `tail` with a leading `…` when truncated
- In `buildChatList`: if mode is `initial`/`recent`, load previews for the **post-filter** composer IDs; set `listSummary` per mode:
  - `activity` → `h.subtitle`
  - `initial`/`recent` → derived text, else fall back to `h.subtitle`
  - `hidden` → `undefined` / empty

### 3. View wiring — [`src/chatBrowserView.ts`](src/chatBrowserView.ts)

- Add `previewMode` to `ViewFilters`; initialize from `vscode.workspace.getConfiguration('cursorChatBrowser').get('listPreview', 'activity')`
- Pass `previewMode` into `buildChatList`
- Handle `setPreviewMode` message → update filter, `configuration.update(..., Global)`, refresh
- Subscribe to `onDidChangeConfiguration` for that key → refresh
- Toolbar `<select id="previewMode">` with the four options
- In `renderChatCard`, render `c.listSummary` instead of `c.subtitle` for the summary line (omit when empty)

### 4. Settings — [`package.json`](package.json)

```json
"contributes.configuration": {
  "title": "Cursor Chat Browser",
  "properties": {
    "cursorChatBrowser.listPreview": {
      "type": "string",
      "enum": ["activity", "initial", "recent", "hidden"],
      "default": "activity",
      "description": "Summary line under each chat title in the Chat Browser list."
    }
  }
}
```

### 5. Docs — short note in [`README.md`](README.md) under features / data sources

## Defaults / constraints

- No new Cursor DB writes; FTS reads stay read-only
- No full transcript parsing into structured turns (FTS format does not support it reliably)
- Preference persisted in VS Code settings (not the sidecar metadata file)
