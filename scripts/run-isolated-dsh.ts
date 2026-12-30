import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const dshHome = path.join(projectRoot, '.dsh-home');
const dshBin = path.join(projectRoot, 'node_modules', '.bin', 'dsh');
const patchPath = path.join(projectRoot, 'cordis.patch.yml');

fs.mkdirSync(dshHome, { recursive: true });

// Ensure dist/index.js is built before booting isolated dsh
const distEntry = path.join(projectRoot, 'dist', 'index.js');
if (!fs.existsSync(distEntry)) {
  console.log('[isolated-dsh] Building plugin dist/index.js first...');
  const build = spawnSync('pnpm', ['run', 'build'], {
    cwd: projectRoot,
    stdio: 'inherit',
  });
  if (build.status !== 0) {
    process.exit(build.status ?? 1);
  }
}

// Forward extra args; dsh launcher options (--patch) MUST precede app args (--no-open, --port)
const userArgs = process.argv.slice(2);
const dshArgs =
  userArgs.length > 0
    ? [userArgs[0]!, '--patch', patchPath, ...userArgs.slice(1)]
    : ['web', '--patch', patchPath, '--no-open', '--port', '3099'];

console.log(`[isolated-dsh] DSH_HOME=${dshHome}`);
console.log(`[isolated-dsh] Launching: dsh ${dshArgs.join(' ')}`);

const child = spawn(dshBin, dshArgs, {
  cwd: projectRoot,
  env: {
    ...process.env,
    DSH_HOME: dshHome,
  },
  stdio: 'inherit',
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
