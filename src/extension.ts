import * as vscode from 'vscode';
import { ChatBrowserViewProvider } from './chatBrowserView';
import { clearRelatedWorkspaceCache } from './cursorData';
import { MetadataStore } from './metadataStore';

export function activate(context: vscode.ExtensionContext) {
  const meta = new MetadataStore();
  const provider = new ChatBrowserViewProvider(context.extensionUri, meta);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(ChatBrowserViewProvider.viewType, provider),
    vscode.commands.registerCommand('cursorChatBrowser.focus', async () => {
      await vscode.commands.executeCommand('cursorChatBrowser.chats.focus');
    }),
    vscode.commands.registerCommand('cursorChatBrowser.refresh', () => provider.refresh()),
    vscode.commands.registerCommand('cursorChatBrowser.rescanWorkspaces', () => {
      clearRelatedWorkspaceCache();
      provider.refresh();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      clearRelatedWorkspaceCache();
      provider.refresh();
    }),
    vscode.commands.registerCommand('cursorChatBrowser.showAllWorkspaces', () => provider.toggleAllWorkspaces()),
    vscode.commands.registerCommand('cursorChatBrowser.togglePin', async () => {
      void vscode.window.showInformationMessage('Use the Pin button on a chat card in the Chat Browser sidebar.');
    }),
    vscode.commands.registerCommand('cursorChatBrowser.editTags', async () => {
      void vscode.window.showInformationMessage('Use the Tags button on a chat card in the Chat Browser sidebar.');
    }),
    vscode.commands.registerCommand('cursorChatBrowser.openChat', async () => {
      void vscode.window.showInformationMessage('Click a chat card in the Chat Browser sidebar to open it.');
    }),
    { dispose: () => provider.dispose() }
  );
}

export function deactivate() {}
