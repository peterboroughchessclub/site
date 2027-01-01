/**
 * Makes the first administrator, who can then add everyone else on the website.
 *
 *   node scripts/add-admin.ts --local     for trying things on this computer
 *   node scripts/add-admin.ts --remote    for the real database
 *
 * It asks for a name and a password. The password is not shown, stored or sent: only a salted hash of a key made
 * from it goes into the database. Running it again with the same name sets a new password.
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { passwordKey, SHORTEST_PASSWORD } from '../src/core/password.ts';

const where = process.argv[2];
if (where !== '--local' && where !== '--remote') stop('Say --local or --remote');

let isHidden = false;
const output = new Writable({
  write(chunk: Buffer, _encoding, next) {
    if (!isHidden) process.stdout.write(chunk);
    next();
  },
});
const lines = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
const typed = lines[Symbol.asyncIterator]();
const name = await ask('Name: ');
if (!/^[\p{L}\d .@_-]{1,60}$/u.test(name)) stop('Use letters, digits, spaces, dots, hyphens, _ or @');
const password = await ask('Password: ', true);
if (password.length < SHORTEST_PASSWORD) stop(`Use at least ${String(SHORTEST_PASSWORD)} characters`);
if ((await ask('The same again: ', true)) !== password) stop('These two are different');
lines.close();

const salt = randomBytes(32).toString('hex');
const keyHash = createHash('sha256').update(salt + (await passwordKey(name, password))).digest('hex');
const folder = mkdtempSync(join(tmpdir(), 'club-'));
try {
  const file = join(folder, 'admin.sql');
  // `name` was checked above, and the others are hex.
  writeFileSync(file, `INSERT INTO users (name, salt, keyHash, isAdmin) VALUES ('${name}', '${salt}', '${keyHash}', 1)
    ON CONFLICT (name) DO UPDATE SET salt = excluded.salt, keyHash = excluded.keyHash, isAdmin = 1;
    DELETE FROM sessions WHERE user = (SELECT id FROM users WHERE name = '${name}');`);
  const command = `npx --yes wrangler@4 d1 execute club ${where} --yes --file "${file}"`;
  const { status } = spawnSync(command, { cwd: join(import.meta.dirname, '../server'), shell: true, stdio: ['ignore', 'ignore', 'inherit'] });
  if (status !== 0) stop('The database did not take it');
  console.log(`${name} can sign in now.`);
} finally {
  rmSync(folder, { recursive: true });
}

async function ask(question: string, hidden = false): Promise<string> {
  process.stdout.write(question);
  isHidden = hidden;
  const { value } = await typed.next();
  isHidden = false;
  if (hidden) process.stdout.write('\n');
  return String(value ?? '').trim();
}

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}
