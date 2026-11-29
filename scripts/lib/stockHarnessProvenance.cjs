const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const sourceEntries = ['convex', 'src', 'shared', 'package.json', 'tsconfig.json', 'convex.json'];

function digestEntries(root, entries) {
  const digest = crypto.createHash('sha256');
  function visit(relative) {
    const absolute = path.join(root, relative);
    const stat = fs.lstatSync(absolute);
    digest.update(`${relative.length}:${relative}:`);
    if (stat.isSymbolicLink()) throw Error(`Source snapshot contains a symlink and cannot be qualified: ${relative}`);
    if (stat.isDirectory()) { digest.update('directory:'); for (const child of fs.readdirSync(absolute).sort()) visit(path.join(relative, child)); }
    else if (stat.isFile()) { digest.update(`file:${stat.mode}:${stat.size}:`); digest.update(fs.readFileSync(absolute)); }
    else throw Error(`Unsupported source snapshot entry: ${relative}`);
  }
  for (const entry of entries) if (fs.existsSync(path.join(root, entry))) visit(entry);
  return digest.digest('hex');
}

function copySourceSnapshot(source, destination, afterCopy = () => {}) {
  const before = digestEntries(source, sourceEntries);
  for (const entry of sourceEntries) {
    const input = path.join(source, entry);
    if (!fs.existsSync(input)) continue;
    if (fs.statSync(input).isDirectory()) fs.cpSync(input, path.join(destination, entry), { recursive: true });
    else fs.copyFileSync(input, path.join(destination, entry));
  }
  afterCopy();
  const copied = digestEntries(destination, sourceEntries);
  if (before !== copied || before !== digestEntries(source, sourceEntries)) throw Error('Source changed during snapshot copying; rerun against a stable checkout.');
  return copied;
}

module.exports = { copySourceSnapshot, digestEntries, sourceEntries };
