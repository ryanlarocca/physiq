// Lets `node --test v2/tests/` work on Node versions that no longer accept a bare directory:
// the directory resolves to this file, which loads every *.test.mjs beside it.
const fs = require('node:fs');
const path = require('node:path');
for (const f of fs.readdirSync(__dirname).filter((n) => n.endsWith('.test.mjs')).sort()) {
  import(path.join(__dirname, f));
}
