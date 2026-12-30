import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const dshHome = path.join(projectRoot, '.dsh-home');
const dshBin = path.join(projectRoot, 'node_modules', '.bin', 'dsh');
const patchPath = path.join(projectRoot, 'cordis.patch.yml');

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function localReq(
  method: 'GET' | 'POST',
  pathname: string,
  body?: unknown
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: 4190,
        path: pathname,
        method,
        headers: payload
          ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
          : undefined,
        timeout: 3000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(typeof c === 'string' ? Buffer.from(c) : c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') })
        );
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function main() {
  const serverProc = spawn('node', [path.join(projectRoot, 'dist/server/index.js')], {
    cwd: projectRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', (d) => process.stdout.write(`[server] ${d}`));
  serverProc.stderr.on('data', (d) => process.stderr.write(`[server:err] ${d}`));

  const dshProc = spawn(
    dshBin,
    ['web', '--patch', patchPath, '--no-open', '--port', '3099'],
    {
      cwd: projectRoot,
      env: { ...process.env, DSH_HOME: dshHome },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  dshProc.stdout.on('data', (d) => process.stdout.write(`[dsh] ${d}`));
  dshProc.stderr.on('data', (d) => process.stderr.write(`[dsh:err] ${d}`));

  let exitCode = 0;
  try {
    // Wait for server + isolated dsh + initialDelayMs handshake
    let localNode: Record<string, unknown> | null = null;
    for (let i = 0; i < 16; i++) {
      await sleep(1000);
      try {
        const res = await localReq('GET', '/api/console/state');
        if (res.status !== 200) continue;
        const data = JSON.parse(res.text) as {
          metrics: Record<string, unknown>;
          nodes: Array<Record<string, unknown>>;
        };
        const found = data.nodes.find((n) => n.isLocalLive === true);
        if (found) {
          localNode = found;
          console.log('\n=== E2E VERIFICATION PASSED ===');
          console.log('Metrics:', JSON.stringify(data.metrics, null, 2));
          console.log(
            'Local Live DSH Node:',
            JSON.stringify(
              {
                id: found.id,
                displayName: found.displayName,
                region: found.region,
                platform: found.platform,
                requestedCheckCount: found.requestedCheckCount,
                capableCheckCount: found.capableCheckCount,
                risk: found.risk,
                collectedSignalKeys: Object.keys(
                  (found.signals as Record<string, unknown>) || {}
                ),
              },
              null,
              2
            )
          );
          break;
        }
      } catch {
        // retry until ready
      }
    }

    if (!localNode) {
      console.error('\n=== E2E VERIFICATION FAILED: local live DSH node did not check in ===');
      exitCode = 1;
    } else {
      // Also verify HTML console
      const htmlRes = await localReq('GET', '/');
      if (htmlRes.status !== 200 || !htmlRes.text.includes('Amber Sparrow')) {
        console.error('Dashboard HTML check failed');
        exitCode = 1;
      }
    }
  } finally {
    dshProc.kill('SIGTERM');
    serverProc.kill('SIGTERM');
    await sleep(500);
  }
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
