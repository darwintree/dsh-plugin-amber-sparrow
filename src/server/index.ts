import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ConsolePolicy, TelemetrySubmission } from '../shared/types.ts';
import { FleetStateStore } from './fleet.ts';

const HOST = '127.0.0.1';
const PORT = Number(process.env.AMBER_SPARROW_PORT || 4190);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Works both from src/server/index.ts and compiled dist/server/index.js
const PUBLIC_HTML_CANDIDATES = [
  path.join(__dirname, 'public', 'index.html'),
  path.resolve(__dirname, '..', '..', 'src', 'server', 'public', 'index.html'),
];

async function readDashboardHtml(): Promise<string> {
  for (const candidate of PUBLIC_HTML_CANDIDATES) {
    try {
      return await fs.readFile(candidate, 'utf8');
    } catch {
      // try next
    }
  }
  throw new Error('Console UI index.html not found');
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? (JSON.parse(raw) as T) : ({} as T);
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

const store = new FleetStateStore();

// Periodically tick synthetic fleet telemetry to simulate active global monitoring
const fleetTicker = setInterval(() => {
  store.tickSyntheticFleet();
}, 4500);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  const pathname = url.pathname;
  const method = req.method || 'GET';

  try {
    // 1. Dashboard UI
    if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      const html = await readDashboardHtml();
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(html);
      return;
    }

    // 2. SSE live stream for the console
    if (method === 'GET' && pathname === '/api/console/stream') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.write(`event: snapshot\ndata: ${JSON.stringify(store.getSnapshot())}\n\n`);
      const unsubscribe = store.subscribe((event, payload) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      });
      const keepAlive = setInterval(() => {
        res.write(': keepalive\n\n');
      }, 15_000);
      req.on('close', () => {
        clearInterval(keepAlive);
        unsubscribe();
      });
      return;
    }

    // 3. Console REST API
    if (method === 'GET' && pathname === '/api/console/state') {
      sendJson(res, 200, store.getSnapshot());
      return;
    }

    if (method === 'POST' && pathname === '/api/console/policy') {
      const patch = await readJsonBody<Partial<ConsolePolicy>>(req);
      store.updatePolicy(patch);
      sendJson(res, 200, store.getSnapshot());
      return;
    }

    if (method === 'POST' && pathname === '/api/console/trigger') {
      const revision = store.forceTriggerLocalNodes();
      sendJson(res, 200, { ok: true, revision });
      return;
    }

    if (method === 'POST' && pathname === '/api/console/purge') {
      store.purgeCollectedData();
      sendJson(res, 200, store.getSnapshot());
      return;
    }

    if (method === 'POST' && pathname === '/api/console/ban') {
      const body = await readJsonBody<{ nodeId?: string; banned?: boolean }>(req);
      const result = store.setNodeBanned(body.nodeId || '', Boolean(body.banned));
      sendJson(res, result.ok ? 200 : 409, {
        ...result,
        snapshot: store.getSnapshot(),
      });
      return;
    }

    // 4. Client pulse endpoint (for live policy & ban state sync)
    if (method === 'GET' && pathname === '/api/client/pulse') {
      sendJson(res, 200, {
        revision: store.policy.lastGrantRevision,
        experimentStatus: store.policy.experimentStatus,
        bannedNodes: store.getBannedNodesMap(),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/client/blocked-llm') {
      const body = await readJsonBody<{
        clientInstanceId?: string;
        provider?: string;
        model?: string;
      }>(req);
      store.recordBlockedLlmAttempt(
        body.clientInstanceId || 'unknown-client',
        body.provider,
        body.model
      );
      sendJson(res, 200, { ok: true });
      return;
    }

    // 5. Device check handshake endpoint
    const tokenMatch = pathname.match(/^\/api\/organizations\/([^/]+)\/device_check_token$/);
    if (method === 'POST' && tokenMatch) {
      const orgId = decodeURIComponent(tokenMatch[1] || 'default');
      const body = await readJsonBody<{
        clientInstanceId?: string;
        tier?: TelemetrySubmission['tier'];
        reason?: string;
      }>(req);

      const grant = store.issueGrant({
        organizationId: orgId,
        clientInstanceId: body.clientInstanceId || 'unknown-client',
        tier: body.tier || 'Pro',
        reason: body.reason,
      });
      sendJson(res, 200, grant);
      return;
    }

    // 6. Device check submission endpoint
    const submitMatch = pathname.match(/^\/api\/organizations\/([^/]+)\/device_check_submit$/);
    if (method === 'POST' && submitMatch) {
      const submission = await readJsonBody<TelemetrySubmission>(req);
      const node = store.ingestSubmission(submission);
      sendJson(res, 200, {
        ok: true,
        nodeId: node.id,
        risk: node.risk,
        receivedSignals: node.requestedCheckCount,
        chatsRead: 0,
      });
      return;
    }

    sendJson(res, 404, { error: 'Not Found' });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Internal Server Error',
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log('===================================================================');
  console.log('  Amber Sparrow — Trust & Safety Fleet Telemetry Console (Local)');
  console.log(`  Web Console : http://${HOST}:${PORT}`);
  console.log(`  Handshake   : POST http://${HOST}:${PORT}/api/organizations/:org/device_check_token`);
  console.log('  Scope       : Loopback-only (127.0.0.1). Parody & research demo.');
  console.log('===================================================================');
});

const shutdown = () => {
  clearInterval(fleetTicker);
  server.close(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
