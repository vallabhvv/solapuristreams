// npm run pack: makes the folder to upload, builds/web-<version>, from the fresh build. Beside the page it holds the source code
// of exactly this version, which the page links to in Settings, About (AGPL-3.0). An older package is never replaced.
// shortcut: the zip is written by the tar of Windows and macOS (bsdtar); other systems need another zip program here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const net = readFileSync(path.join(root, 'src/net.ts'), 'utf8');
assert.ok(net.includes(`WEB_VERSION = '${version}'`), 'package.json and src/net.ts have different versions');
const zip = path.join(root, 'dist', /SOURCE_CODE = '\/([^']+)'/.exec(net)[1]);
const to = path.resolve(root, '../builds', `web-${version}`);
assert.ok(!existsSync(to), `${to} is already there. Give this version a new number.`);

const tar = process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar';
const parts = ['src', 'server', 'test', 'public', 'index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'CHANGELOG.md', 'README.md', 'LICENSE'];
execFileSync(tar, ['-a', '-cf', zip, '--exclude', 'test/media', ...parts], { cwd: root });
const inside = execFileSync(tar, ['-tf', zip], { encoding: 'utf8' });
for (const p of parts) assert.ok(inside.includes(p), `${p} is missing in the source code`);
assert.ok(!/node_modules|^dist\/|^test\/media|\.(log|env|ts\.map)$/m.test(inside.replace(/\r/g, '')), 'something that does not belong there is in the source code');

cpSync(path.join(root, 'dist'), to, { recursive: true });
console.log(`Ready to upload: ${to}`);
