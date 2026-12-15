import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { ChatMetadata, MetadataFile } from './types';

const METADATA_VERSION = 1 as const;

export class MetadataStore {
  private readonly filePath: string;
  private cache: MetadataFile;

  constructor(filePath?: string) {
    this.filePath = filePath ?? path.join(os.homedir(), '.cursor', 'chat-browser', 'metadata.json');
    this.cache = this.load();
  }

  get all(): Record<string, ChatMetadata> {
    return this.cache.chats;
  }

  get(composerId: string): ChatMetadata {
    return this.cache.chats[composerId] ?? {};
  }

  update(composerId: string, patch: Partial<ChatMetadata>): ChatMetadata {
    const current = this.cache.chats[composerId] ?? {};
    const next: ChatMetadata = { ...current, ...patch };
    if (patch.tags) {
      next.tags = normalizeTags(patch.tags);
    }
    this.cache.chats[composerId] = next;
    this.save();
    return next;
  }

  togglePin(composerId: string): ChatMetadata {
    const current = this.get(composerId);
    const pinned = !current.pinned;
    return this.update(composerId, {
      pinned,
      pinnedAt: pinned ? Date.now() : undefined,
    });
  }

  setTags(composerId: string, tags: string[]): ChatMetadata {
    return this.update(composerId, { tags: normalizeTags(tags) });
  }

  toggleArchived(composerId: string): ChatMetadata {
    const current = this.get(composerId);
    return this.update(composerId, { archived: !current.archived });
  }

  markOpened(composerId: string): void {
    this.update(composerId, { lastOpenedAt: Date.now() });
  }

  private load(): MetadataFile {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { version: METADATA_VERSION, chats: {} };
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as MetadataFile;
      if (!raw || raw.version !== METADATA_VERSION || typeof raw.chats !== 'object') {
        return { version: METADATA_VERSION, chats: {} };
      }
      return raw;
    } catch {
      return { version: METADATA_VERSION, chats: {} };
    }
  }

  private save(): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.cache, null, 2), 'utf8');
  }
}

function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    const t = tag.trim().toLowerCase();
    if (!t || seen.has(t)) {
      continue;
    }
    seen.add(t);
    out.push(t);
  }
  return out;
}
