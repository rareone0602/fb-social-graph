import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

export function sourceHash() {
  const hash = createHash('sha256');
  for (const dir of ['js', 'scripts']) {
    for (const name of readdirSync(dir).filter(n => n.endsWith('.js')).sort()) {
      hash.update(name).update(readFileSync(dir + '/' + name));
    }
  }
  return hash.digest('hex');
}
