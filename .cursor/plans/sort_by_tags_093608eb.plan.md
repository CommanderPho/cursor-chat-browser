---
name: Sort by tags
overview: Add a Tags option to Chats Sort-by that orders chats by their sidecar tags, with untagged chats last and the existing recency order as the tie-break.
todos:
  - id: types
    content: Add tags to ChatSortBy and keep GroupSortBy without it
    status: completed
  - id: sort
    content: Sort buildChatList by tag list, untagged last, then lastUpdatedAt
    status: completed
  - id: ui-docs
    content: Add Tags to Chats Sort-by and update README and CHANGELOG
    status: completed
isProject: false
---

# Sort by tags

Chats Sort-by is `updated` | `created` | `alpha` in [src/types.ts](src/types.ts). The list order is applied in `buildChatList` in [src/cursorData.ts](src/cursorData.ts) (pinned chats stay first). Group by Tag already exists and only buckets by the first tag; it does not sort the flat list by tags.

## Behavior

Add `tags` to **Chats Sort-by** only, labeled `Tags`.

- Pinned chats stay above unpinned chats, same as the other modes.
- Compare `meta.tags` in stored order (already lowercased). First tag is the primary key, then later tags. `alpha, beta` comes before `alpha, gamma`.
- Chats with no tags come after every tagged chat.
- Same tag list: newer `lastUpdatedAt` first, matching the default recency order inside a tag.
- **Group Sort-By** stays Time Created / Time Updated / Alphabetical. Within a group, cards follow this chat order because groups keep the list order from `buildChatList`.

## Code

- [src/types.ts](src/types.ts): `ChatSortBy` gains `'tags'`. Split `GroupSortBy` off that union so it stays `'updated' | 'created' | 'alpha'`.
- [src/chatBrowserView.ts](src/chatBrowserView.ts): separate chat vs group option lists. Accept `tags` only in `setChatSortBy`. Add `<option value="tags">Tags</option>` on `#chatSortBy`.
- [src/cursorData.ts](src/cursorData.ts): handle `case 'tags'` in the existing sort switch.
- [README.md](README.md) sort sentence and an Unreleased line in [CHANGELOG.md](CHANGELOG.md).
