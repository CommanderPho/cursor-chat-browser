---
name: Open as Editor
overview: Add a distinct "Open as Editor" action on each chat card that opens the composer in an editor tab, while "Open" and card clicks stay on the agent pane.
todos:
  - id: split-open-api
    content: Split tryOpenComposer into pane vs editor attempts with view-specific success checks
    status: completed
  - id: webview-button
    content: Add Open as Editor button and pass view through the webview message
    status: completed
  - id: docs
    content: Update README click-to-open sentence and CHANGELOG
    status: completed
isProject: false
---

# Open as Editor

Today [src/cursorData.ts](src/cursorData.ts) `tryOpenComposer` always tries the agent pane first, then an editor tab only as a fallback:

```715:721:src/cursorData.ts
  // Verified on recent Cursor builds: (id, { view: 'pane' | 'editor' }).
  const openAttempts: unknown[][] = [
    [composerId, { view: 'pane' }],
    [composerId, { view: 'editor', openInNewTab: true }],
    [composerId],
  ];
```

The sidebar button and card click both call that path from [src/chatBrowserView.ts](src/chatBrowserView.ts).

## Behavior

- **Open** (button and card click): `composer.openComposer(id, { view: 'pane' })`, then a bare `composer.openComposer(id)` only if the pane call does not actually select the chat. Do not fall through to an editor tab.
- **Open as Editor** (new button): `composer.openComposer(id, { view: 'editor', openInNewTab: true })`, then `{ view: 'editor' }` without `openInNewTab` if the first call does not open a tab.
- Call `composer.focusComposer` only after a pane open. After an editor open it can pull focus back to the agent pane.
- Keep marking `lastOpenedAt` for both actions.

## Verification

`isComposerOpenNow` treats a chat already selected in the pane as success. That would mark an editor open as successful even when no editor tab appeared.

- Pane success: existing checks (`selectedComposerIds` / `lastFocusedComposerIds` / `composer.getOrderedSelectedComposerIds`).
- Editor success: composer id appears in `vscode.window.tabGroups` tab inputs (custom editor URIs, not only `activeTextEditor`). Pane selection alone is not enough.

## UI

In the card actions in [src/chatBrowserView.ts](src/chatBrowserView.ts), add a secondary button next to **Open**:

- Label: `Open as Editor`
- `data-act="open-editor"` posts `openChat` with `view: 'editor'`
- **Open** and the card body keep posting `view: 'pane'` (default)

Actions already wrap, so the longer label fits the sidebar.

Update the one click-to-open sentence in [README.md](README.md) so it describes both views. Add an Unreleased line in [CHANGELOG.md](CHANGELOG.md).

No new command-palette command: `cursorChatBrowser.openChat` has no selected chat and only shows a hint. Both actions stay on the card.