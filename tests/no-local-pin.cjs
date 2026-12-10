const assert=require('node:assert/strict');
const fs=require('node:fs');
const s=fs.readFileSync('app.js','utf8');
assert.doesNotMatch(s,/gatePin|prefs\.pin|set-pin|PIN incorrecto|Introduce el PIN/);
assert.match(s,/localStorage\.removeItem\('tt-pin'\)/);
assert.match(s,/await openDB\(\);state\.trips=await idbAll\('trips'\)/);
assert.match(fs.readFileSync('accounts.js','utf8'),/auth\.signInWithPassword/);
console.log('PASS: obsolete PIN removed, database loading and account login preserved');