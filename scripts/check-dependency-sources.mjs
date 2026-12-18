import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const problems = [];
let archives = 0;

for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) {
  for (const [name, spec] of Object.entries(manifest[group] ?? {})) {
    if (/^(?:git\+|git:|github:|file:|link:|workspace:|https?:)/i.test(spec)) {
      problems.push(`${name} uses a non-registry dependency specification`);
    }
  }
}

for (const [name, entry] of Object.entries(lock.packages ?? {})) {
  if (!entry.resolved) continue;
  archives += 1;
  try {
    const url = new URL(entry.resolved);
    if (url.origin !== 'https://registry.npmjs.org') {
      problems.push(`${name} resolves through ${url.origin}`);
    }
  } catch {
    problems.push(`${name} has an invalid resolved URL`);
  }
}

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  console.log(`All ${archives} locked package archives resolve through the public npm registry.`);
}
