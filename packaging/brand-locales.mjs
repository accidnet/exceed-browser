// Chromium DataPack v5. Preserve IDs, aliases and non-brand messages.
import {readFile, readdir, writeFile} from 'node:fs/promises';
import path from 'node:path';

export function brandPack(bytes) {
  if (bytes.readUInt32LE(0) !== 5 || bytes[4] !== 1) throw Error('Expected a UTF-8 Chromium DataPack v5');
  const count = bytes.readUInt16LE(8);
  const firstOffset = bytes.readUInt32LE(14);
  const index = Buffer.from(bytes.subarray(0, firstOffset));
  const chunks = [index];
  let offset = firstOffset;
  for (let i = 0; i < count; i++) {
    const entry = 12 + 6 * i;
    const start = bytes.readUInt32LE(entry + 2);
    const end = bytes.readUInt32LE(entry + 8);
    let value = bytes.subarray(start, end);
    const text = value.toString('utf8');
    if (text === 'Chromium' || text.endsWith(' - Chromium')) {
      value = Buffer.from(text.slice(0, -8) + 'Exceed Browser');
    }
    index.writeUInt32LE(offset, entry + 2);
    chunks.push(value);
    offset += value.length;
  }
  index.writeUInt32LE(offset, 14 + 6 * count);
  return Buffer.concat(chunks);
}

export async function brandLocales(directory) {
  for (const file of await readdir(directory)) {
    if (!file.endsWith('.pak')) continue;
    const location = path.join(directory, file);
    await writeFile(location, brandPack(await readFile(location)));
  }
}
