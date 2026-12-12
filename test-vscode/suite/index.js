// Finds the *.test.js files next to this one and runs their tests one after another, inside VS Code.
// Each file exports a list of [name, async function]. Any failure fails the whole run.
const { readdirSync } = require('node:fs');
const { join } = require('node:path');

async function run() {
  const failures = [];
  for (const file of readdirSync(__dirname).filter((f) => f.endsWith('.test.js')).sort()) {
    for (const [name, test] of require(join(__dirname, file))) {
      try {
        await test();
        console.log(`ok - ${name}`);
      } catch (error) {
        failures.push(name);
        console.log(`not ok - ${name}\n${error instanceof Error ? error.stack : error}`);
      }
    }
  }
  if (failures.length) {
    throw new Error(`${failures.length} test(s) failed: ${failures.join('; ')}`);
  }
}

module.exports = { run };
