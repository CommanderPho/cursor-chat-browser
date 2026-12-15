---
name: chat-browser-organize
description: Suggest tags, pins, and notes for Cursor chats using the Chat Browser sidecar metadata; help the user find chats by topic. Use when organizing agent chats, tagging conversations, or locating prior chats by theme.
---

# Chat Browser organize

## What exists

- **UI:** Cursor extension `cursor-chat-browser` — Activity Bar → Chat Browser
- **Metadata sidecar:** `~/.cursor/chat-browser/metadata.json` (pins, tags, notes, archived)
- Do **not** edit Cursor’s `state.vscdb`

## When helping the user

1. Prefer concrete tag names: short lowercase (`fig4`, `batch`, `globus`, `heuristic-v2`).
2. Suggest pinning only high-signal recurring chats.
3. For “find that chat about X”, tell them to use the Chat Browser search box (titles + contents via Cursor FTS).
4. If they want agent-automated tagging later, note MCP over the sidecar is a v2 idea — not available yet.

## Metadata shape

```json
{
  "version": 1,
  "chats": {
    "<composerId>": {
      "pinned": true,
      "pinnedAt": 0,
      "tags": ["example"],
      "note": "optional",
      "archived": false
    }
  }
}
```
