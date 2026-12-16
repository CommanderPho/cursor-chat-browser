export type GroupByMode = 'none' | 'workspace' | 'folder' | 'tag' | 'mode';

/** Time Updated / Time Created / Alphabetical / Tags */
export type ChatSortBy = 'updated' | 'created' | 'alpha' | 'tags';
/** Time Updated / Time Created / Alphabetical */
export type GroupSortBy = 'updated' | 'created' | 'alpha';

/** Summary line under each chat title in the list. */
export type PreviewMode = 'activity' | 'initial' | 'recent' | 'hidden';

export type PreviewPartRole = 'user' | 'agent';

export interface PreviewPart {
  role: PreviewPartRole;
  text: string;
}

export interface ChatHeader {
  composerId: string;
  workspaceId: string;
  name: string;
  subtitle: string;
  createdAt: number;
  lastUpdatedAt: number;
  isDraft: boolean;
  isArchivedCursor: boolean;
  isSubagent: boolean;
  unifiedMode: string;
}

export interface WorkspaceLocation {
  id: string;
  kind: 'folder' | 'workspace' | 'unknown';
  /** Absolute fs path when known. */
  fsPath?: string;
  /** Label for Group by Workspace (folder basename or .code-workspace name). */
  workspaceLabel: string;
  /** Label for Group by Folder (containing folder basename). */
  folderLabel: string;
}

export interface ChatMetadata {
  pinned?: boolean;
  pinnedAt?: number;
  tags?: string[];
  note?: string;
  archived?: boolean;
  lastOpenedAt?: number;
}

export interface ChatListItem extends ChatHeader {
  isOpen: boolean;
  isFocused: boolean;
  cursorPinned: boolean;
  meta: ChatMetadata;
  searchSnippet?: string;
  /** Computed summary under the title (activity / prompt); omit when hidden or when parts are used. */
  listSummary?: string;
  /** Structured recent preview (user vs agent). Preferred over listSummary when present. */
  listSummaryParts?: PreviewPart[];
  workspaceLabel: string;
  folderLabel: string;
}

export interface MetadataFile {
  version: 1;
  chats: Record<string, ChatMetadata>;
}

export interface ListChatsOptions {
  workspaceId: string | undefined;
  /**
   * Stores included when All workspaces is off.
   * Undefined means the window has no workspace (list is unscoped).
   * An empty array matches no chats.
   */
  workspaceIds: string[] | undefined;
  includeAllWorkspaces: boolean;
  includeDrafts: boolean;
  includeArchived: boolean;
  includeSubagents: boolean;
  query: string;
  pinnedOnly: boolean;
  openOnly: boolean;
  chatSortBy: ChatSortBy;
  previewMode: PreviewMode;
}
