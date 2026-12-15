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
}

export interface MetadataFile {
  version: 1;
  chats: Record<string, ChatMetadata>;
}

export interface ListChatsOptions {
  workspaceId: string | undefined;
  includeAllWorkspaces: boolean;
  includeDrafts: boolean;
  includeArchived: boolean;
  includeSubagents: boolean;
  query: string;
  pinnedOnly: boolean;
  openOnly: boolean;
  tagFilter: string | undefined;
}
