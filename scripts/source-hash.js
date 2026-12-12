import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

export function sourceHash() {
  const hash = createHash('sha256');
  for (const dir of ['js', 'scripts']) {
    for (const name of readdirSync(dir).filter(n => n.endsWith('.js')).sort()) {
      hash.update(name).update(readFileSync(dir + '/' + name));
    }
  }
  for (const name of ['vendor/acorn-8.17.0.mjs', 'vendor/LICENSE-Acorn']) {
    hash.update(name).update(readFileSync(name));
  }
  return hash.digest('hex');
}
