import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const src = path.join(repoRoot, 'plugin');
const dest = path.join(os.homedir(), '.cursor', 'plugins', 'local', 'cursor-chat-browser-plugin');

if (!fs.existsSync(path.join(src, '.cursor-plugin', 'plugin.json'))) {
  console.error(`Missing plugin manifest at ${src}`);
  process.exit(1);
}

fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(src, dest, {
  recursive: true,
  filter: (p) => !p.includes(`${path.sep}.vscode${path.sep}`) && !p.endsWith(`${path.sep}.vscode`),
});

console.log(`Synced plugin → ${dest}`);
