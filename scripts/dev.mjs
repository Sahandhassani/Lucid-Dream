import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');

if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error('Astral Projection needs Node.js 24 or newer. Install Node.js 24 LTS, then run npm install again.');
  process.exit(1);
}
const children = [];
if (existsSync('server/index.mjs')) {
  children.push(spawn(process.execPath, ['--env-file-if-exists=.env', 'server/index.mjs'], { stdio: 'inherit', env: process.env }));
}
children.push(spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', process.env.PORT || '5173', ...process.argv.slice(2)], { stdio: 'inherit', env: process.env }));
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exitCode = code;
}
for (const child of children) child.on('exit', code => stop(code || 0));
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
