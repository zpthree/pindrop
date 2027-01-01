// Runs the full 4-phase Bombadil specification suite (or a single phase)
// sequentially against isolated app + MongoDB instances and prints an
// aggregated suite summary.
//
// Usage:
//   node bombadil/run-all.mjs [--phase 1|2|3|4] [--server dev|build] [--mode test|fuzz] [extra run.mjs flags...]
//
// Examples:
//   npm run test:bombadil:all
//   npm run test:bombadil:all -- --phase 1 --time-limit 30s
//   npm run build && npm run test:bombadil:all -- --server build --time-limit 20s

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

export const BOMBADIL_SPECS = [
 { phase: 1, slug: 'create-issues', file: 'bombadil/specs/create-issues.spec.ts' },
 { phase: 1, slug: 'browse-issues', file: 'bombadil/specs/browse-issues.spec.ts' },
 { phase: 1, slug: 'issue-detail', file: 'bombadil/specs/issue-detail.spec.ts' },
 { phase: 2, slug: 'auth-public', file: 'bombadil/specs/auth-public.spec.ts' },
 { phase: 2, slug: 'projects-and-profiles', file: 'bombadil/specs/projects-and-profiles.spec.ts' },
 { phase: 2, slug: 'proofs', file: 'bombadil/specs/proofs.spec.ts' },
 { phase: 3, slug: 'file-viewer', file: 'bombadil/specs/file-viewer.spec.ts' },
 { phase: 3, slug: 'review-guides-guest', file: 'bombadil/specs/review-guides-guest.spec.ts' },
 { phase: 4, slug: 'notifications-and-settings', file: 'bombadil/specs/notifications-and-settings.spec.ts' },
 { phase: 4, slug: 'workspace-admin', file: 'bombadil/specs/workspace-admin.spec.ts' }
];

function parseArgs(argv) {
 let phase = null;
 const forward = [];
 for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === '--phase') {
   phase = Number(argv[++i]);
  } else {
   forward.push(arg);
  }
 }
 if (phase !== null && ![1, 2, 3, 4].includes(phase)) {
  console.error(`Invalid --phase "${phase}". Use 1, 2, 3, or 4.`);
  process.exit(1);
 }
 return { phase, forward };
}

function runOne(specFile, forward) {
 return new Promise((resolveExit, reject) => {
  const child = spawn(process.execPath, [resolve('bombadil/run.mjs'), specFile, ...forward], {
   stdio: 'inherit'
  });
  child.on('error', reject);
  child.on('exit', (code, signal) => resolveExit(signal ? 1 : (code ?? 1)));
 });
}

async function main() {
 const { phase, forward } = parseArgs(process.argv.slice(2));
 const selected = phase ? BOMBADIL_SPECS.filter((s) => s.phase === phase) : BOMBADIL_SPECS;

 const results = [];
 for (const spec of selected) {
  console.log(`\n====================================================================`);
  console.log(`Phase ${spec.phase} · ${spec.slug} (${spec.file})`);
  console.log(`====================================================================`);
  const started = Date.now();
  const exitCode = await runOne(spec.file, forward);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  results.push({ ...spec, exitCode, seconds });
 }

 console.log('\n==================== Bombadil Suite Summary ====================');
 console.log(`${'Phase'.padEnd(7)} ${'Spec'.padEnd(28)} ${'Duration'.padStart(9)}  Status`);
 console.log('-'.repeat(64));
 for (const row of results) {
  const status =
   row.exitCode === 0
    ? '🟢 Passed'
    : row.exitCode === 3
      ? '🟡 Coverage gap (exit 3)'
      : `🔴 Failed (exit ${row.exitCode})`;
  console.log(
   `P${row.phase}`.padEnd(7) +
    ` ${row.slug.padEnd(28)} ${(row.seconds + 's').padStart(9)}  ${status}`
  );
 }
 console.log('-'.repeat(64));
 const failed = results.filter((r) => r.exitCode !== 0);
 console.log(`Total: ${results.length - failed.length}/${results.length} passed`);

 if (failed.some((r) => r.exitCode === 2)) process.exitCode = 2;
 else if (failed.some((r) => r.exitCode === 1)) process.exitCode = 1;
 else if (failed.length > 0) process.exitCode = 3;
}

await main();
