// Read-only, redacted source/artifact inventory. Never opens runtime databases or Data/.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../..');
const ignored = new Set(['node_modules', 'Data', '.local-postgres', '.git']);
const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignored.has(entry.name) || entry.isSymbolicLink()) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (/\.(?:ts|tsx|js|cjs|mjs|json|md|html|txt|map|log|example|bat|ps1|sh)$/.test(file) || /(?:^|\.)env(?:$|\.)/.test(entry.name)) files.push(file);
  }
}
walk(root);
const findings = [], env = new Map();
const secretValues = new Set();
for (const file of files.filter(f => /^\.env/.test(path.basename(f)) && !/example/.test(f))) {
  const config = require('dotenv').parse(fs.readFileSync(file));
  for (const [key, value] of Object.entries(config)) if (/SECRET|PASSWORD|DATABASE_URL|PRIVATE_KEY/.test(key) && value.length >= 8) secretValues.add(value);
}
for (const file of files) {
  const relative = path.relative(root, file).replaceAll('\\', '/');
  const source = fs.readFileSync(file, 'utf8');
  const lines = source.split('\n');
  lines.forEach((line, i) => {
    const uri = /postgres(?:ql)?:\/\/[^\s"'<>`]+/g;
    for (const match of line.matchAll(uri)) {
      let realTarget = false;
      try {
        const url = new URL(match[0]);
        // Placeholder passwords (brackets, your_, example, changeme, ...) are
        // documentation, not credentials. Anything else with a password on a
        // hosted endpoint is treated as a real literal.
        const placeholder = /[\[\]]|your_|example|changeme|placeholder|xxx+|password/i.test(url.password);
        realTarget = Boolean(url.password) && !placeholder && /\.supabase\.(co|com)$/.test(url.hostname);
      } catch {}
      findings.push({ file: relative, line: i + 1, kind: realTarget ? 'CLOUD_CREDENTIAL_LITERAL' : 'DB_URI_REVIEW' });
    }
    if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(line)) findings.push({ file: relative, line: i + 1, kind: 'PRIVATE_KEY_MARKER_REVIEW' });
    if (!/^\.env/.test(path.basename(file))) for (const value of secretValues) if (line.includes(value)) findings.push({ file: relative, line: i + 1, kind: 'CONFIGURED_SECRET_MATCH' });
    for (const match of line.matchAll(/(?:process\.env|import\.meta\.env|\benv)\.([A-Z][A-Z0-9_]+)/g)) {
      const locations = env.get(match[1]) || new Set(); locations.add(relative); env.set(match[1], locations);
    }
  });
}
console.log(JSON.stringify({ filesScanned: files.length, gitPresent: fs.existsSync(path.join(root, '.git')),
  findings, environment: Object.fromEntries([...env].sort().map(([key, value]) => [key, [...value]])) }, null, 2));
