---
name: Rename chat browser plugin
overview: Rename the local Cursor companion plugin from `cursor-chat-browser` to `cursor-chat-browser-plugin` (folder + manifest + docs/workspace pointers) so it no longer collides with the VS Code extension package name.
todos:
  - id: move-folder
    content: Move local plugin dir to cursor-chat-browser-plugin
    status: completed
  - id: update-manifest-docs
    content: Update plugin.json name/version, CHANGELOG, plugin README
    status: completed
  - id: update-extension-refs
    content: Fix workspace + extension README paths to new plugin folder
    status: completed
isProject: false
---

# Rename Cursor plugin away from extension name

## Current collision

- **Extension** (unchanged): [`package.json`](C:\Users\pho\repos\VSCode Extensions\cursor-chat-browser\package.json) `"name": "cursor-chat-browser"`
- **Plugin** (rename): [`~/.cursor/plugins/local/cursor-chat-browser/.cursor-plugin/plugin.json`](C:\Users\pho\.cursor\plugins\local\cursor-chat-browser\.cursor-plugin\plugin.json) also `"name": "cursor-chat-browser"`

**Chosen new identity:** `cursor-chat-browser-plugin` (folder under `~/.cursor/plugins/local/` must match the plugin `name` for local discovery).

## Changes

1. **Move the plugin directory**
   - `C:\Users\pho\.cursor\plugins\local\cursor-chat-browser` → `C:\Users\pho\.cursor\plugins\local\cursor-chat-browser-plugin`
   - Prefer a filesystem move (keeps skills/LICENSE/CHANGELOG intact); do not leave a duplicate old folder.

2. **Update plugin manifest**
   - In [`.cursor-plugin/plugin.json`](C:\Users\pho\.cursor\plugins\local\cursor-chat-browser\.cursor-plugin\plugin.json): set `"name": "cursor-chat-browser-plugin"`.
   - Bump patch version to `0.1.1` and note the rename in [`CHANGELOG.md`](C:\Users\pho\.cursor\plugins\local\cursor-chat-browser\CHANGELOG.md).

3. **Update plugin docs**
   - [`README.md`](C:\Users\pho\.cursor\plugins\local\cursor-chat-browser\README.md): title/heading to `cursor-chat-browser-plugin`; keep extension path/name as `cursor-chat-browser`.
   - Skill [`skills/chat-browser-organize/SKILL.md`](C:\Users\pho\.cursor\plugins\local\cursor-chat-browser\skills\chat-browser-organize\SKILL.md): leave extension id as `cursor-chat-browser` (correct); no skill rename needed.

4. **Update extension-side pointers**
   - [`cursor-chat-browser.code-workspace`](C:\Users\pho\repos\VSCode Extensions\cursor-chat-browser\cursor-chat-browser.code-workspace): second folder path → `../../../.cursor/plugins/local/cursor-chat-browser-plugin`
   - Extension [`README.md`](C:\Users\pho\repos\VSCode Extensions\cursor-chat-browser\README.md) companion path → `...\local\cursor-chat-browser-plugin\`

5. **After rename**
   - Reload Cursor plugins / window if the old name still appears in the plugins UI.
   - Optionally refresh Supermemory with the new plugin path/name (companion remains extension-first).

## Out of scope

- No changes to the VS Code extension `name`, publisher, or package id.
- No metadata/sidecar path changes (`~/.cursor/chat-browser/` stays as-is).
