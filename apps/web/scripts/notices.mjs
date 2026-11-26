// Carry the bundled libraries' and fonts' original notices into production builds.
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const visited = new Set();
const sections = [];
function collect(file) {
  if (visited.has(file)) return;
  visited.add(file);
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  const dir = dirname(file);
  if (!pkg.name.startsWith('@meridian/')) {
    const files = readdirSync(dir).filter(name => /^(licen[cs]e|copying|notice)(\.|$)/i.test(name));
    if (!files.length) throw Error('Missing bundled license for ' + pkg.name);
    sections.push([pkg.name + ' ' + pkg.version, ...files.map(name => readFileSync(join(dir, name), 'utf8'))].join('\n\n'));
  }
  const require = createRequire(file);
  for (const name of Object.keys(pkg.dependencies ?? {}).sort()) {
    const manifest = require.resolve.paths(name).map(base => join(base, name, 'package.json')).find(existsSync);
    if (!manifest) throw Error('Missing installed dependency ' + name);
    collect(realpathSync(manifest));
  }
}
collect(join(root, 'package.json'));
writeFileSync(join(root, 'dist', 'THIRD-PARTY-NOTICES.txt'), sections.join('\n\n'));
