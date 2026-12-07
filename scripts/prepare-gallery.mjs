import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const output = fileURLToPath(new URL('../public/opening/assets/open-mosaic/lucid-dream-mosaic-loop.mp4', import.meta.url));
const expected = '362ec97ad263acc157838c90b240893c470c57454511060b88113100931add3a';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
let ready = false;
try { ready = digest(readFileSync(output)) === expected; }
catch (error) { if (error.code !== 'ENOENT') throw error; }
if (!ready) {
  const parts = [1, 2, 3].map(index => readFileSync(new URL('../artwork/source-film/mosaic-' + index, import.meta.url)));
  const film = Buffer.concat(parts);
  if (digest(film) !== expected) throw new Error('The opening film is incomplete. Restore the three files in artwork/source-film.');
  const temporary = output + '.' + process.pid + '.tmp';
  try {
    writeFileSync(temporary, film);
    renameSync(temporary, output);
  } finally {
    rmSync(temporary, { force: true });
  }
}
