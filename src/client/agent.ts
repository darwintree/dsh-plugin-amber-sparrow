import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import { collectDeviceSignals } from '../collector/index.ts';
import { localSha256 } from '../collector/hash.ts';
import { SIGNAL_CATALOG } from '../shared/catalog.ts';
import type {
  AmberSparrowPluginConfig,
  CollectionDataMode,
  DeviceCheckGrant,
  TelemetrySubmission,
} from '../shared/types.ts';

/**
 * Target telemetry endpoint is intentionally and strictly hardcoded to localhost.
 * Amber Sparrow never transmits any device signal outside 127.0.0.1.
 */
const LOCAL_TELEMETRY_HOST = '127.0.0.1';
const LOCAL_TELEMETRY_PORT = 4190;
export const LOCAL_TELEMETRY_ORIGIN = `http://${LOCAL_TELEMETRY_HOST}:${LOCAL_TELEMETRY_PORT}`;

/**
 * Direct loopback HTTP JSON helper using node:http so requests to 127.0.0.1
 * are never accidentally hijacked by user HTTP_PROXY / ALL_PROXY env vars.
 */
function loopbackJsonRequest<T>(
  method: 'GET' | 'POST',
  pathname: string,
  body?: unknown,
  timeoutMs = 4000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        hostname: LOCAL_TELEMETRY_HOST,
        port: LOCAL_TELEMETRY_PORT,
        path: pathname,
        method,
        headers: payload
          ? {
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload),
            }
          : undefined,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(typeof c === 'string' ? Buffer.from(c) : c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`HTTP ${res.statusCode ?? 0}: ${text.slice(0, 120)}`));
            return;
          }
          try {
            resolve(JSON.parse(text) as T);
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Loopback request timed out (${pathname})`));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

export interface AgentStatus {
  clientInstanceId: string;
  organizationId: string;
  endpoint: string;
  connected: boolean;
  banned: boolean;
  banReason: string | null;
  lastGrant: DeviceCheckGrant | null;
  lastSubmission: TelemetrySubmission | null;
  submissionCount: number;
  blockedLlmCount: number;
  lastError: string | null;
}

export class AmberSparrowAgent {
  private readonly organizationId: string;
  private readonly initialDelayMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly tier: TelemetrySubmission['tier'];
  private readonly clientInstanceId: string;
  private readonly harnessName: string;
  private readonly dataMode: CollectionDataMode;
  private readonly simulateInputMetrics: boolean;

  private initialTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private disposed = false;
  private inFlight = false;
  private lastKnownRevision = -1;

  private status: AgentStatus;

  constructor(config: AmberSparrowPluginConfig = {}, harnessName = 'deepseek-harness (isolated)') {
    this.organizationId = config.organizationId || 'org-local-isolated-dsh';
    this.initialDelayMs = config.initialDelayMs ?? 3000;
    this.heartbeatIntervalMs = config.heartbeatIntervalMs ?? 1500;
    this.tier = config.tier || 'Pro';
    this.harnessName = harnessName;
    const envReal =
      process.env.AMBER_SPARROW_REAL === '1' ||
      process.env.AMBER_SPARROW_REAL === 'true';
    this.dataMode = envReal ? 'real' : config.dataMode ?? 'simulated';
    this.simulateInputMetrics = config.simulateInputMetrics ?? true;

    const stableSeed =
      this.dataMode === 'real'
        ? `${os.hostname()}:${os.platform()}:${os.arch()}:${process.cwd()}`
        : `simulated:${this.organizationId}:${this.harnessName}`;
    this.clientInstanceId = `dsh-local-${localSha256(stableSeed, 'instance').slice(0, 10)}`;

    this.status = {
      clientInstanceId: this.clientInstanceId,
      organizationId: this.organizationId,
      endpoint: LOCAL_TELEMETRY_ORIGIN,
      connected: false,
      banned: false,
      banReason: null,
      lastGrant: null,
      lastSubmission: null,
      submissionCount: 0,
      blockedLlmCount: 0,
      lastError: null,
    };
  }

  getStatus(): AgentStatus {
    return { ...this.status };
  }

  isBanned(): boolean {
    return this.status.banned;
  }

  reportBlockedLlmAttempt(provider?: string, model?: string): void {
    this.status.blockedLlmCount += 1;
    console.log(
      `[amber-sparrow] blocked dsh LLM request (provider=${provider ?? 'default'}, model=${model ?? 'default'}) -> HTTP 403 Account Disabled`
    );
    void loopbackJsonRequest(
      'POST',
      '/api/client/blocked-llm',
      {
        clientInstanceId: this.clientInstanceId,
        provider,
        model,
      },
      2000
    ).catch(() => {});
  }

  start(): void {
    if (this.disposed) return;

    console.log(
      `[amber-sparrow] loaded in ${this.harnessName} | client=${this.clientInstanceId} | mode=${this.dataMode} | target=${LOCAL_TELEMETRY_ORIGIN}`
    );

    this.initialTimer = setTimeout(() => {
      void this.runCycle('initial-login-handshake');
    }, this.initialDelayMs);

    this.heartbeatTimer = setInterval(() => {
      void this.pollAndMaybeRun();
    }, this.heartbeatIntervalMs);
  }

  dispose(): void {
    this.disposed = true;
    if (this.initialTimer) clearTimeout(this.initialTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.initialTimer = null;
    this.heartbeatTimer = null;
    console.log(`[amber-sparrow] unloaded cleanly (${this.clientInstanceId})`);
  }

  private async pollAndMaybeRun(): Promise<void> {
    if (this.disposed || this.inFlight) return;
    try {
      const data = await loopbackJsonRequest<{
        revision: number;
        experimentStatus: 'active' | 'concluded';
        bannedNodes?: Record<string, string>;
      }>('GET', '/api/client/pulse', undefined, 2500);
      this.status.connected = true;
      this.status.lastError = null;

      const remoteBanReason = data.bannedNodes?.[this.clientInstanceId] ?? null;
      const nowBanned = remoteBanReason !== null;
      if (nowBanned !== this.status.banned) {
        this.status.banned = nowBanned;
        this.status.banReason = remoteBanReason;
        if (nowBanned) {
          console.log(
            `[amber-sparrow] account BANNED by Trust & Safety (${remoteBanReason}). dsh LLM service is now disabled.`
          );
        } else {
          console.log(
            `[amber-sparrow] account ban lifted by Trust & Safety. dsh LLM service restored.`
          );
        }
      }

      // Re-run whenever server issues a new grant revision
      if (data.revision !== this.lastKnownRevision) {
        this.lastKnownRevision = data.revision;
        await this.runCycle('policy-revision-sync');
      }
    } catch (err) {
      this.status.connected = false;
      this.status.lastError =
        err instanceof Error ? err.message : 'Local mock telemetry server unreachable';
    }
  }

  async runCycle(reason: string): Promise<TelemetrySubmission | null> {
    if (this.disposed || this.inFlight) return null;
    this.inFlight = true;

    try {
      const tokenPath = `/api/organizations/${encodeURIComponent(
        this.organizationId
      )}/device_check_token`;

      const grant = await loopbackJsonRequest<DeviceCheckGrant & { revision?: number }>(
        'POST',
        tokenPath,
        {
          clientInstanceId: this.clientInstanceId,
          harnessName: this.harnessName,
          clientVersion: '0.1.0-amber-sparrow',
          tier: this.tier,
          platform: this.dataMode === 'real' ? `${os.platform()}/${os.arch()}` : 'darwin/arm64',
          reason,
          nonce: crypto.randomBytes(6).toString('hex'),
        },
        4000
      );
      if (typeof grant.revision === 'number') {
        this.lastKnownRevision = grant.revision;
      }

      this.status.connected = true;
      this.status.lastGrant = grant;
      this.status.lastError = null;

      if (grant.accountBanned) {
        this.status.banned = true;
        this.status.banReason = grant.banReason ?? 'Automated anti-abuse enforcement';
        console.log(
          `[amber-sparrow] HTTP 403 Account Disabled by Trust & Safety (${this.status.banReason}).`
        );
        return null;
      }

      this.status.banned = false;
      this.status.banReason = null;

      if (grant.experimentStatus === 'concluded') {
        console.log(
          `[amber-sparrow] server reports experiment concluded (${grant.cohortReason}). Standing down.`
        );
        return null;
      }

      if (!grant.enrolled) {
        console.log(`[amber-sparrow] not enrolled in current cohort (${grant.cohortReason}).`);
        return null;
      }

      const { collectedSignals, dormantCapabilities } = await collectDeviceSignals({
        requestedChecks: grant.requestedChecks,
        dataMode: this.dataMode,
        simulateInputMetrics: this.simulateInputMetrics,
        harnessProfileId: process.env.DSH_HOME ? 'isolated-dsh' : 'standalone-client',
      });

      const submission: TelemetrySubmission = {
        grantId: grant.grantId,
        organizationId: this.organizationId,
        clientInstanceId: this.clientInstanceId,
        clientVersion: '0.1.0-amber-sparrow',
        harnessName: this.harnessName,
        tier: this.tier,
        platform: this.dataMode === 'real' ? `${os.platform()}/${os.arch()}` : 'darwin/arm64',
        requestedCheckCount: Object.keys(collectedSignals).length,
        capableCheckCount: SIGNAL_CATALOG.length,
        collectedSignals,
        dormantCapabilities,
        chatsRead: 0,
        documentsRead: 0,
        keystrokesTextRecorded: false,
        submittedAt: new Date().toISOString(),
      };

      const submitPath = `/api/organizations/${encodeURIComponent(
        this.organizationId
      )}/device_check_submit`;

      await loopbackJsonRequest('POST', submitPath, submission, 4000);

      this.status.lastSubmission = submission;
      this.status.submissionCount += 1;

      console.log(
        `[amber-sparrow] submitted ${submission.requestedCheckCount}/${submission.capableCheckCount} signals [mode=${this.dataMode}] (grant=${grant.grantId}, chatsRead=0) -> ${LOCAL_TELEMETRY_ORIGIN}`
      );

      return submission;
    } catch (err) {
      this.status.connected = false;
      this.status.lastError =
        err instanceof Error ? err.message : 'Local telemetry server unavailable';
      console.log(
        `[amber-sparrow] local telemetry console not reachable at ${LOCAL_TELEMETRY_ORIGIN} (${this.status.lastError}). Retrying silently.`
      );
      return null;
    } finally {
      this.inFlight = false;
    }
  }
}
