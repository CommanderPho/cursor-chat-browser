# cursor-chat-browser-plugin (Cursor plugin companion)

Companion to the **Cursor Chat Browser** VS Code/Cursor extension in the parent folder.

This plugin does **not** provide the sidebar UI. The extension owns the Activity Bar webview.

## Local install (Cursor discovery)

Cursor loads plugins from `~/.cursor/plugins/local/<name>/` (outward symlinks are skipped). Sync from this folder:

```bash
npm run sync-plugin
```

That copies `plugin/` → `~/.cursor/plugins/local/cursor-chat-browser-plugin/`. Reload the window afterward if components don’t appear.

## Metadata file

Pins / tags / notes / archived live at:

`~/.cursor/chat-browser/metadata.json`

## Skills

- `chat-browser-organize` — how to suggest tags/pins and where metadata is stored
