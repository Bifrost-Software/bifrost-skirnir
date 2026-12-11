// Prints the CHANGELOG.md section of the version in package.json, and fails if there is none.
// CI runs it so that a version can't reach main undescribed; the release uses it as its notes.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const { version } = require(join(root, 'package.json'));
const lines = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').split(/\r?\n/);
const start = lines.findIndex((line) => line === `## ${version}` || line.startsWith(`## ${version} `));
const rest = lines.slice(start + 1);
const end = rest.findIndex((line) => line.startsWith('## '));
const notes = rest.slice(0, end === -1 ? undefined : end).join('\n').trim();

if (start === -1 || !notes) {
  console.error(`CHANGELOG.md has no section for ${version}.`);
  process.exitCode = 1;
} else {
  console.log(notes);
}
