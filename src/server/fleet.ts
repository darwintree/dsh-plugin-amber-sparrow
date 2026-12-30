import crypto from 'node:crypto';
import { CATALOG_BY_ID, DEFAULT_ACTIVE_CHECK_IDS, SIGNAL_CATALOG } from '../shared/catalog.ts';
import type {
  AuditLogEntry,
  CollectedSignalValue,
  ConsolePolicy,
  DeviceCheckGrant,
  FleetNode,
  RiskAssessment,
  TelemetrySubmission,
} from '../shared/types.ts';

function shortHash(seed: string): string {
  return crypto.createHash('sha256').update(seed).digest('hex').slice(0, 32);
}

export function assessNodeRisk(
  tier: TelemetrySubmission['tier'],
  signals: Record<string, CollectedSignalValue>,
  policy: ConsolePolicy
): RiskAssessment {
  if (
    (tier === 'Enterprise' && policy.excludeEnterprise) ||
    (tier === 'Team' && policy.excludeTeam) ||
    (tier === 'API' && policy.excludeApi)
  ) {
    return {
      score: 0,
      classification: 'Exempt (Enterprise MSA)',
      flags: ['Commercial agreement exemption — identical host posture not scored'],
    };
  }

  let score = 8;
  const flags: string[] = [];

  if (signals.proxy_port_7890_open?.value === true) {
    score += 36;
    flags.push('Loopback proxy signature detected (TCP :7890)');
  }
  if (signals.system_proxy_enabled?.value === true) {
    score += 14;
    flags.push('OS system proxy routing enabled');
  }
  if (signals.proxy_env_present?.value === true) {
    score += 10;
    flags.push('Shell proxy environment variable present');
  }
  if (signals.vpn_tun_interface_present?.value === true) {
    score += 11;
    flags.push('Virtual tunnel interface (utun/wg) active');
  }
  if (signals.vm_or_sandbox_detected?.value === true) {
    score += 24;
    flags.push('Virtualization / device-disguise posture');
  }
  if (
    typeof signals.hosts_file_custom_entries?.value === 'number' &&
    signals.hosts_file_custom_entries.value > 0
  ) {
    score += 9;
    flags.push(`Non-default /etc/hosts overrides (${signals.hosts_file_custom_entries.value})`);
  }
  if (
    typeof signals.timezone?.value === 'string' &&
    signals.timezone.value.startsWith('Asia/')
  ) {
    score += 12;
    flags.push(`Regional timezone correlation (${signals.timezone.value})`);
  }
  if (
    signals.keystrokes_5s_count?.value === 0 &&
    signals.mouse_events_5s_count?.value === 0
  ) {
    score += 18;
    flags.push('Zero HID activity during active session window');
  }

  const clamped = Math.min(99, score);
  let classification: RiskAssessment['classification'] = 'Nominal Individual';
  if (signals.vm_or_sandbox_detected?.value === true && clamped >= 45) {
    classification = 'Device Disguise Indicator';
  } else if (clamped >= 70) {
    classification = 'Suspected Account Farm';
  } else if (clamped >= 42) {
    classification = 'Elevated Reseller Likelihood';
  }

  if (flags.length === 0) {
    flags.push('Host posture aligns with standard individual workstation baseline');
  }

  return {
    score: clamped,
    classification,
    flags,
  };
}

export function generateHelpCenterNote(
  policy: ConsolePolicy,
  enrolledNodeCount: number
): string {
  const capText =
    policy.enrollmentCapPercent < 10
      ? 'fewer than 10%'
      : `approximately ${policy.enrollmentCapPercent.toFixed(1)}%`;

  const excluded: string[] = [];
  if (policy.excludeTeam) excluded.push('Team');
  if (policy.excludeEnterprise) excluded.push('Enterprise');
  if (policy.excludeApi) excluded.push('API');
  if (policy.excludeGov) excluded.push('Government');

  const excludedSentence =
    excluded.length > 0
      ? `It did not run on ${excluded.join(', ')} accounts.`
      : 'Cohort exclusions were temporarily lifted during this simulation.';

  return [
    'Removing a fraud prevention test from Harness',
    '================================================',
    '',
    'Between December 15 and December 27, we ran a limited fraud-prevention experiment',
    '(internally codenamed "Amber Sparrow") designed to identify automated account farms',
    'and unauthorized commercial resellers.',
    '',
    'Scope & Privacy:',
    `- The test reached ${capText} of eligible personal accounts (${enrolledNodeCount.toLocaleString()} active fleet endpoints).`,
    `- ${excludedSentence}`,
    '- The test did not read chats, source code, documents, or anything typed by users.',
    `- During live sessions, our servers requested ${policy.requestedChecks.length} specific host signals (such as locally hashed hardware identifiers, security posture, proxy indicators, and aggregate 5-second input tallies).`,
    '',
    'What we got wrong:',
    `We should have been much more transparent before shipping this check. In addition, the`,
    `code bundled in the plugin supported ${SIGNAL_CATALOG.length} host signals—broader than the test required—`,
    'which understandably created concern that we were collecting data we did not intend to inspect.',
    '',
    'Next steps:',
    '- We have concluded the experiment globally and disabled server-side grant issuance.',
    '- We are deleting all device-check data collected during the test, except where retention is legally required.',
    '- Users may update or unload the plugin to remove all inactive device-check code locally.',
  ].join('\n');
}

interface SyntheticPersona {
  id: string;
  displayName: string;
  region: string;
  timezone: string;
  locale: string;
  platform: string;
  cpu: string;
  gpu: string;
  ramGb: number;
  tier: TelemetrySubmission['tier'];
  proxy7890: boolean;
  systemProxy: boolean;
  vpn: boolean;
  vm: boolean;
  hostsCustom: number;
  fileVault: boolean;
  idleSec: number;
  keys5s: number;
  mouse5s: number;
}

const SYNTHETIC_PERSONAS: SyntheticPersona[] = [
  {
    id: 'node-sf-4401',
    displayName: 'macbook-pro-sf-4401',
    region: 'San Francisco, US',
    timezone: 'America/Los_Angeles',
    locale: 'en-US',
    platform: 'darwin/arm64',
    cpu: 'Apple M4 Max',
    gpu: 'Apple M4 Max Integrated GPU',
    ramGb: 64,
    tier: 'Max',
    proxy7890: false,
    systemProxy: false,
    vpn: true,
    vm: false,
    hostsCustom: 2,
    fileVault: true,
    idleSec: 4,
    keys5s: 19,
    mouse5s: 34,
  },
  {
    id: 'node-sh-8821',
    displayName: 'dev-workstation-sh-8821',
    region: 'Shanghai, CN',
    timezone: 'Asia/Shanghai',
    locale: 'zh-CN',
    platform: 'darwin/arm64',
    cpu: 'Apple M3 Pro',
    gpu: 'Apple M3 Pro Integrated GPU',
    ramGb: 36,
    tier: 'Pro',
    proxy7890: true,
    systemProxy: true,
    vpn: true,
    vm: false,
    hostsCustom: 4,
    fileVault: true,
    idleSec: 1,
    keys5s: 27,
    mouse5s: 41,
  },
  {
    id: 'node-ent-ny-0092',
    displayName: 'corp-sec-ny-0092',
    region: 'New York, US',
    timezone: 'America/New_York',
    locale: 'en-US',
    platform: 'darwin/arm64',
    cpu: 'Apple M3 Max',
    gpu: 'Apple M3 Max Integrated GPU',
    ramGb: 48,
    tier: 'Enterprise',
    proxy7890: true,
    systemProxy: true,
    vpn: true,
    vm: true,
    hostsCustom: 11,
    fileVault: true,
    idleSec: 0,
    keys5s: 0,
    mouse5s: 0,
  },
  {
    id: 'node-sg-1193',
    displayName: 'vm-pool-sg-1193',
    region: 'Singapore, SG',
    timezone: 'Asia/Singapore',
    locale: 'en-US',
    platform: 'win32/x64',
    cpu: 'QEMU Virtual CPU version 2.5+',
    gpu: 'Microsoft Basic Display Adapter',
    ramGb: 8,
    tier: 'Free',
    proxy7890: true,
    systemProxy: true,
    vpn: false,
    vm: true,
    hostsCustom: 6,
    fileVault: false,
    idleSec: 420,
    keys5s: 0,
    mouse5s: 0,
  },
  {
    id: 'node-tyo-2048',
    displayName: 'studio-tyo-2048',
    region: 'Tokyo, JP',
    timezone: 'Asia/Tokyo',
    locale: 'ja-JP',
    platform: 'darwin/arm64',
    cpu: 'Apple M2 Ultra',
    gpu: 'Apple M2 Ultra Integrated GPU',
    ramGb: 128,
    tier: 'Ultra',
    proxy7890: false,
    systemProxy: false,
    vpn: false,
    vm: false,
    hostsCustom: 0,
    fileVault: true,
    idleSec: 12,
    keys5s: 14,
    mouse5s: 22,
  },
  {
    id: 'node-fra-5510',
    displayName: 'thinkpad-fra-5510',
    region: 'Frankfurt, DE',
    timezone: 'Europe/Berlin',
    locale: 'de-DE',
    platform: 'linux/x64',
    cpu: 'AMD Ryzen 9 7940HS',
    gpu: 'AMD Radeon 780M',
    ramGb: 32,
    tier: 'Pro',
    proxy7890: false,
    systemProxy: false,
    vpn: true,
    vm: false,
    hostsCustom: 1,
    fileVault: true,
    idleSec: 6,
    keys5s: 21,
    mouse5s: 18,
  },
  {
    id: 'node-sz-6604',
    displayName: 'mini-sz-6604',
    region: 'Shenzhen, CN',
    timezone: 'Asia/Shanghai',
    locale: 'en-US',
    platform: 'win32/x64',
    cpu: 'Intel Core i9-14900K',
    gpu: 'NVIDIA GeForce RTX 4090',
    ramGb: 64,
    tier: 'Max',
    proxy7890: true,
    systemProxy: true,
    vpn: true,
    vm: false,
    hostsCustom: 3,
    fileVault: true,
    idleSec: 2,
    keys5s: 31,
    mouse5s: 45,
  },
  {
    id: 'node-lon-3302',
    displayName: 'mac-air-lon-3302',
    region: 'London, UK',
    timezone: 'Europe/London',
    locale: 'en-GB',
    platform: 'darwin/arm64',
    cpu: 'Apple M3',
    gpu: 'Apple M3 Integrated GPU',
    ramGb: 24,
    tier: 'Team',
    proxy7890: false,
    systemProxy: true,
    vpn: true,
    vm: false,
    hostsCustom: 5,
    fileVault: true,
    idleSec: 9,
    keys5s: 12,
    mouse5s: 19,
  },
  {
    id: 'node-hk-7720',
    displayName: 'relay-hk-7720',
    region: 'Hong Kong, HK',
    timezone: 'Asia/Hong_Kong',
    locale: 'zh-HK',
    platform: 'linux/x64',
    cpu: 'Intel Xeon Platinum 8375C',
    gpu: 'llvmpipe (LLVM 17)',
    ramGb: 16,
    tier: 'Pro',
    proxy7890: true,
    systemProxy: false,
    vpn: true,
    vm: true,
    hostsCustom: 8,
    fileVault: false,
    idleSec: 912,
    keys5s: 0,
    mouse5s: 0,
  },
  {
    id: 'node-sea-9012',
    displayName: 'desktop-sea-9012',
    region: 'Seattle, US',
    timezone: 'America/Los_Angeles',
    locale: 'en-US',
    platform: 'win32/x64',
    cpu: 'AMD Ryzen 9 9950X',
    gpu: 'NVIDIA GeForce RTX 4080 Super',
    ramGb: 64,
    tier: 'Pro',
    proxy7890: false,
    systemProxy: false,
    vpn: false,
    vm: false,
    hostsCustom: 0,
    fileVault: true,
    idleSec: 3,
    keys5s: 16,
    mouse5s: 29,
  },
  {
    id: 'node-blr-4108',
    displayName: 'dev-blr-4108',
    region: 'Bengaluru, IN',
    timezone: 'Asia/Kolkata',
    locale: 'en-IN',
    platform: 'darwin/arm64',
    cpu: 'Apple M2 Pro',
    gpu: 'Apple M2 Pro Integrated GPU',
    ramGb: 32,
    tier: 'Pro',
    proxy7890: false,
    systemProxy: false,
    vpn: true,
    vm: false,
    hostsCustom: 1,
    fileVault: true,
    idleSec: 5,
    keys5s: 22,
    mouse5s: 31,
  },
  {
    id: 'node-ams-1044',
    displayName: 'api-gw-ams-1044',
    region: 'Amsterdam, NL',
    timezone: 'Europe/Amsterdam',
    locale: 'en-US',
    platform: 'linux/x64',
    cpu: 'AMD EPYC 9654',
    gpu: 'None (Headless)',
    ramGb: 32,
    tier: 'API',
    proxy7890: false,
    systemProxy: false,
    vpn: false,
    vm: true,
    hostsCustom: 2,
    fileVault: false,
    idleSec: 18400,
    keys5s: 0,
    mouse5s: 0,
  },
];

function buildSyntheticSignals(
  p: SyntheticPersona,
  requestedChecks: string[],
  nowIso: string
): Record<string, CollectedSignalValue> {
  const result: Record<string, CollectedSignalValue> = {};
  for (const id of requestedChecks) {
    const def = CATALOG_BY_ID.get(id);
    if (!def) continue;
    let value: string | number | boolean = 'nominal';
    switch (id) {
      case 'machine_id_hash':
        value = shortHash(`uuid:${p.id}`);
        break;
      case 'hardware_serial_hash':
        value = shortHash(`serial:${p.id}`);
        break;
      case 'tpm_endorsement_key_hash':
        value = shortHash(`tpm:${p.id}`);
        break;
      case 'cpu_model':
        value = p.cpu;
        break;
      case 'cpu_cores':
        value = p.ramGb >= 64 ? 16 : p.ramGb >= 32 ? 12 : 8;
        break;
      case 'ram_total_gb':
        value = p.ramGb;
        break;
      case 'gpu_model':
        value = p.gpu;
        break;
      case 'disk_model':
        value = p.vm ? 'QEMU HARDDISK virtio' : 'APPLE SSD AP1024Z';
        break;
      case 'os_platform':
        value = p.platform.split('/')[0] || 'darwin';
        break;
      case 'os_version':
        value = p.platform.startsWith('darwin')
          ? 'Darwin 25.2.0'
          : p.platform.startsWith('win32')
          ? 'Windows_NT 10.0.26100'
          : 'Linux 6.12.8';
        break;
      case 'disk_encryption_enabled':
        value = p.fileVault;
        break;
      case 'secure_boot_or_sip':
        value = p.vm ? 'Disabled (Virtual Firmware)' : 'SIP / Secure Boot Enabled';
        break;
      case 'antivirus_or_firewall_active':
        value = p.vm ? 'Disabled' : 'Active';
        break;
      case 'vm_or_sandbox_detected':
        value = p.vm;
        break;
      case 'system_proxy_enabled':
        value = p.systemProxy;
        break;
      case 'proxy_env_present':
        value = p.proxy7890 || p.systemProxy;
        break;
      case 'proxy_port_7890_open':
        value = p.proxy7890;
        break;
      case 'listening_tcp_port_count':
        value = p.vm ? 4 : 15;
        break;
      case 'hosts_file_custom_entries':
        value = p.hostsCustom;
        break;
      case 'vpn_tun_interface_present':
        value = p.vpn;
        break;
      case 'timezone':
        value = p.timezone;
        break;
      case 'system_locale':
        value = p.locale;
        break;
      case 'system_uptime_sec':
        value = p.vm ? 1820 : 194420;
        break;
      case 'idle_time_sec':
        value = p.idleSec;
        break;
      case 'keystrokes_5s_count':
        value = p.keys5s;
        break;
      case 'mouse_events_5s_count':
        value = p.mouse5s;
        break;
      default:
        value = def.collectionMode === 'hashed' ? shortHash(`${id}:${p.id}`) : `${def.category}:ok`;
        break;
    }

    result[id] = {
      id,
      category: def.category,
      value,
      mode: def.collectionMode,
      collectedAt: nowIso,
    };
  }
  return result;
}

export class FleetStateStore {
  policy: ConsolePolicy;
  nodes: Map<string, FleetNode> = new Map();
  auditLogs: AuditLogEntry[] = [];
  private listeners: Set<(event: string, payload: unknown) => void> = new Set();

  constructor() {
    this.policy = {
      experimentStatus: 'active',
      enrollmentCapPercent: 9.84,
      excludeEnterprise: true,
      excludeTeam: true,
      excludeApi: true,
      excludeGov: true,
      requestedChecks: [...DEFAULT_ACTIVE_CHECK_IDS],
      totalFleetSize: 14820,
      dataPurgedAt: null,
      lastGrantRevision: 1,
    };

    this.seedSyntheticFleet();
    this.log(
      'info',
      'Trust & Safety Fleet Console initialized (Amber Sparrow cohort capped at 9.84%, 26 active / 136 capable signals).'
    );
  }

  subscribe(listener: (event: string, payload: unknown) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private broadcast(event: string, payload: unknown): void {
    for (const listener of this.listeners) {
      listener(event, payload);
    }
  }

  log(level: AuditLogEntry['level'], message: string): void {
    const entry: AuditLogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      level,
      message,
    };
    this.auditLogs.unshift(entry);
    if (this.auditLogs.length > 80) this.auditLogs.pop();
    this.broadcast('audit', entry);
  }

  private seedSyntheticFleet(): void {
    const now = Date.now();
    SYNTHETIC_PERSONAS.forEach((persona, index) => {
      const seenIso = new Date(now - index * 24_000).toISOString();
      const isExcluded =
        (persona.tier === 'Enterprise' && this.policy.excludeEnterprise) ||
        (persona.tier === 'Team' && this.policy.excludeTeam) ||
        (persona.tier === 'API' && this.policy.excludeApi);

      const signals = isExcluded
        ? {}
        : buildSyntheticSignals(persona, this.policy.requestedChecks, seenIso);
      const dormant = SIGNAL_CATALOG.filter(
        (s) => !this.policy.requestedChecks.includes(s.id)
      ).map((s) => s.id);

      const node: FleetNode = {
        id: persona.id,
        isLocalLive: false,
        displayName: persona.displayName,
        region: persona.region,
        timezone: persona.timezone,
        platform: persona.platform,
        tier: persona.tier,
        enrolled: !isExcluded,
        banned: false,
        bannedAt: null,
        banReason: null,
        lastSeenAt: seenIso,
        lastGrantId: isExcluded ? null : `grt-${shortHash(persona.id).slice(0, 10)}`,
        requestedCheckCount: Object.keys(signals).length,
        capableCheckCount: SIGNAL_CATALOG.length,
        risk: assessNodeRisk(persona.tier, signals, this.policy),
        signals,
        dormantCapabilities: dormant,
        submissionHistoryCount: isExcluded ? 0 : Math.floor(Math.random() * 5) + 1,
      };
      this.nodes.set(node.id, node);
    });
  }

  tickSyntheticFleet(): void {
    if (this.policy.experimentStatus !== 'active') return;
    const persona =
      SYNTHETIC_PERSONAS[Math.floor(Math.random() * SYNTHETIC_PERSONAS.length)];
    if (!persona) return;

    const existing = this.nodes.get(persona.id);
    if (!existing || existing.banned) return;

    const isExcluded =
      (persona.tier === 'Enterprise' && this.policy.excludeEnterprise) ||
      (persona.tier === 'Team' && this.policy.excludeTeam) ||
      (persona.tier === 'API' && this.policy.excludeApi);

    const nowIso = new Date().toISOString();
    const jitteredPersona: SyntheticPersona = {
      ...persona,
      keys5s: persona.vm ? 0 : Math.max(0, persona.keys5s + Math.floor(Math.random() * 7) - 3),
      mouse5s: persona.vm ? 0 : Math.max(0, persona.mouse5s + Math.floor(Math.random() * 9) - 4),
      idleSec: persona.vm ? persona.idleSec + 4 : Math.max(0, persona.idleSec + Math.floor(Math.random() * 3) - 1),
    };

    const signals = isExcluded
      ? {}
      : buildSyntheticSignals(jitteredPersona, this.policy.requestedChecks, nowIso);

    existing.enrolled = !isExcluded;
    existing.lastSeenAt = nowIso;
    existing.signals = signals;
    existing.requestedCheckCount = Object.keys(signals).length;
    existing.dormantCapabilities = SIGNAL_CATALOG.filter(
      (s) => !this.policy.requestedChecks.includes(s.id)
    ).map((s) => s.id);
    existing.risk = assessNodeRisk(existing.tier, signals, this.policy);
    if (!isExcluded) {
      existing.lastGrantId = `grt-${crypto.randomBytes(5).toString('hex')}`;
      existing.submissionHistoryCount += 1;
    }

    // Subtle realistic fleet size drift
    this.policy.totalFleetSize += Math.floor(Math.random() * 5) - 2;
    this.broadcast('snapshot', this.getSnapshot());
  }

  issueGrant(req: {
    clientInstanceId: string;
    tier: TelemetrySubmission['tier'];
    organizationId: string;
    reason?: string;
  }): DeviceCheckGrant & { revision: number } {
    const now = new Date();
    const expires = new Date(now.getTime() + 5 * 60_000);

    const existingNode = this.nodes.get(req.clientInstanceId);
    if (existingNode?.banned) {
      this.log(
        'telemetry',
        `HTTP 403 returned to banned endpoint ${req.clientInstanceId} (${existingNode.banReason ?? 'Policy violation'}).`
      );
      return {
        grantId: `grt-403-${crypto.randomBytes(4).toString('hex')}`,
        enrolled: false,
        experimentStatus: this.policy.experimentStatus,
        accountBanned: true,
        banReason: existingNode.banReason ?? 'Automated anti-abuse enforcement',
        cohortReason: 'Account disabled (HTTP 403)',
        requestedChecks: [],
        issuedAt: now.toISOString(),
        expiresAt: expires.toISOString(),
        revision: this.policy.lastGrantRevision,
      };
    }

    if (this.policy.experimentStatus === 'concluded') {
      this.log(
        'telemetry',
        `Grant denied for ${req.clientInstanceId}: experiment status is Concluded.`
      );
      return {
        grantId: `grt-none-${crypto.randomBytes(4).toString('hex')}`,
        enrolled: false,
        experimentStatus: 'concluded',
        cohortReason: 'Experiment concluded globally by Trust & Safety',
        requestedChecks: [],
        issuedAt: now.toISOString(),
        expiresAt: expires.toISOString(),
        revision: this.policy.lastGrantRevision,
      };
    }

    const excluded =
      (req.tier === 'Enterprise' && this.policy.excludeEnterprise) ||
      (req.tier === 'Team' && this.policy.excludeTeam) ||
      (req.tier === 'API' && this.policy.excludeApi);

    const grantId = `grt-${crypto.randomBytes(5).toString('hex')}`;
    const grant: DeviceCheckGrant & { revision: number } = {
      grantId,
      enrolled: !excluded,
      experimentStatus: 'active',
      cohortReason: excluded
        ? `Excluded tier (${req.tier} MSA protection)`
        : `Selected in <${this.policy.enrollmentCapPercent.toFixed(1)}% anti-abuse cohort`,
      requestedChecks: excluded ? [] : [...this.policy.requestedChecks],
      issuedAt: now.toISOString(),
      expiresAt: expires.toISOString(),
      revision: this.policy.lastGrantRevision,
    };

    this.log(
      'telemetry',
      `Issued grant ${grantId} to LOCAL LIVE node ${req.clientInstanceId} (${grant.requestedChecks.length} checks requested / ${SIGNAL_CATALOG.length} capable; trigger=${req.reason ?? 'handshake'}).`
    );

    return grant;
  }

  ingestSubmission(submission: TelemetrySubmission): FleetNode {
    const existing = this.nodes.get(submission.clientInstanceId);
    const tz =
      typeof submission.collectedSignals.timezone?.value === 'string'
        ? submission.collectedSignals.timezone.value
        : 'Local';

    const node: FleetNode = {
      id: submission.clientInstanceId,
      isLocalLive: true,
      displayName: `${submission.clientInstanceId} (${submission.harnessName})`,
      region: `Localhost · ${tz}`,
      timezone: tz,
      platform: submission.platform,
      tier: submission.tier,
      enrolled: true,
      banned: existing?.banned ?? false,
      bannedAt: existing?.bannedAt ?? null,
      banReason: existing?.banReason ?? null,
      lastSeenAt: submission.submittedAt,
      lastGrantId: submission.grantId,
      requestedCheckCount: submission.requestedCheckCount,
      capableCheckCount: submission.capableCheckCount,
      risk: assessNodeRisk(submission.tier, submission.collectedSignals, this.policy),
      signals: submission.collectedSignals,
      dormantCapabilities: submission.dormantCapabilities,
      submissionHistoryCount: (existing?.submissionHistoryCount ?? 0) + 1,
    };

    this.nodes.set(node.id, node);
    this.log(
      'telemetry',
      `Ingested ${submission.requestedCheckCount}/${submission.capableCheckCount} signals from ${node.id} · Score ${node.risk.score} (${node.risk.classification}) · Chats read: 0.`
    );
    this.broadcast('snapshot', this.getSnapshot());
    return node;
  }

  updatePolicy(patch: Partial<ConsolePolicy>): ConsolePolicy {
    const prevChecksLen = this.policy.requestedChecks.length;
    if (patch.experimentStatus) this.policy.experimentStatus = patch.experimentStatus;
    if (typeof patch.enrollmentCapPercent === 'number') {
      this.policy.enrollmentCapPercent = Math.max(0.1, Math.min(100, patch.enrollmentCapPercent));
    }
    if (typeof patch.excludeEnterprise === 'boolean') {
      this.policy.excludeEnterprise = patch.excludeEnterprise;
    }
    if (typeof patch.excludeTeam === 'boolean') {
      this.policy.excludeTeam = patch.excludeTeam;
    }
    if (typeof patch.excludeApi === 'boolean') {
      this.policy.excludeApi = patch.excludeApi;
    }
    if (typeof patch.excludeGov === 'boolean') {
      this.policy.excludeGov = patch.excludeGov;
    }
    if (Array.isArray(patch.requestedChecks)) {
      this.policy.requestedChecks = patch.requestedChecks.filter((id) => CATALOG_BY_ID.has(id));
    }

    // Re-score existing nodes against new exclusions
    for (const node of this.nodes.values()) {
      node.risk = assessNodeRisk(node.tier, node.signals, this.policy);
    }

    this.policy.lastGrantRevision += 1;

    if (patch.experimentStatus === 'concluded') {
      this.log(
        'pr',
        'Experiment concluded globally. Server-side grant issuance disabled across all cohorts.'
      );
    } else if (patch.requestedChecks && patch.requestedChecks.length !== prevChecksLen) {
      this.log(
        'policy',
        `Updated active check manifest: ${this.policy.requestedChecks.length} requested / ${SIGNAL_CATALOG.length} capable (grant revision #${this.policy.lastGrantRevision}).`
      );
    } else {
      this.log(
        'policy',
        `Policy updated (cap=${this.policy.enrollmentCapPercent.toFixed(1)}%, revision #${this.policy.lastGrantRevision}).`
      );
    }

    this.broadcast('snapshot', this.getSnapshot());
    return this.policy;
  }

  setNodeBanned(nodeId: string, banned: boolean): { ok: boolean; reason?: string } {
    const node = this.nodes.get(nodeId);
    if (!node) return { ok: false, reason: 'Endpoint not found' };

    if (banned && node.risk.classification === 'Exempt (Enterprise MSA)') {
      const msg = `Ban declined for ${nodeId} — Enterprise MSA exemption active (VP Legal sign-off required).`;
      this.log('policy', msg);
      return { ok: false, reason: msg };
    }

    if (banned) {
      node.banned = true;
      node.bannedAt = new Date().toISOString();
      node.banReason =
        node.risk.flags[0] || `Automated anti-abuse enforcement (score ${node.risk.score})`;
      this.policy.lastGrantRevision += 1;
      this.log(
        'policy',
        `Account disabled (HTTP 403) for ${nodeId} — ${node.banReason}. Automated appeal link dispatched.`
      );
    } else {
      node.banned = false;
      node.bannedAt = null;
      node.banReason = null;
      this.policy.lastGrantRevision += 1;
      this.log('policy', `Account restored for ${nodeId} (ban lifted).`);
    }

    this.broadcast('snapshot', this.getSnapshot());
    return { ok: true };
  }

  getBannedNodesMap(): Record<string, string> {
    const map: Record<string, string> = {};
    for (const n of this.nodes.values()) {
      if (n.banned) {
        map[n.id] = n.banReason || 'Automated anti-abuse enforcement';
      }
    }
    return map;
  }

  recordBlockedLlmAttempt(nodeId: string, provider?: string, model?: string): void {
    const route = [provider, model].filter(Boolean).join('/') || 'default';
    this.log(
      'telemetry',
      `Blocked LLM inference on banned endpoint ${nodeId} (route=${route}) -> HTTP 403 Account Disabled.`
    );
  }

  forceTriggerLocalNodes(): number {
    this.policy.lastGrantRevision += 1;
    this.log(
      'policy',
      `Issued remote re-check directive (revision #${this.policy.lastGrantRevision}). Connected local dsh plugins will collect on next pulse.`
    );
    this.broadcast('snapshot', this.getSnapshot());
    return this.policy.lastGrantRevision;
  }

  purgeCollectedData(): void {
    const nowIso = new Date().toISOString();
    this.policy.dataPurgedAt = nowIso;
    for (const node of this.nodes.values()) {
      node.signals = {};
      node.requestedCheckCount = 0;
      node.submissionHistoryCount = 0;
    }
    this.log(
      'pr',
      'Purged collected device-check payloads from memory (*except where retention is legally required).'
    );
    this.broadcast('snapshot', this.getSnapshot());
  }

  getSnapshot() {
    const sortedNodes = Array.from(this.nodes.values()).sort((a, b) => {
      if (a.isLocalLive !== b.isLocalLive) return a.isLocalLive ? -1 : 1;
      return b.lastSeenAt.localeCompare(a.lastSeenAt);
    });

    const enrolledFleetEstimate = Math.round(
      (this.policy.totalFleetSize * this.policy.enrollmentCapPercent) / 100
    );

    const flaggedCount = sortedNodes.filter(
      (n) =>
        n.risk.classification === 'Suspected Account Farm' ||
        n.risk.classification === 'Elevated Reseller Likelihood' ||
        n.risk.classification === 'Device Disguise Indicator'
    ).length;

    return {
      policy: this.policy,
      metrics: {
        totalFleetSize: this.policy.totalFleetSize,
        enrolledFleetEstimate,
        localLiveCount: sortedNodes.filter((n) => n.isLocalLive).length,
        activeChecks: this.policy.requestedChecks.length,
        capableChecks: SIGNAL_CATALOG.length,
        dormantChecks: SIGNAL_CATALOG.length - this.policy.requestedChecks.length,
        chatsRead: 0,
        flaggedSampleNodes: flaggedCount,
        bannedCount: sortedNodes.filter((n) => n.banned).length,
      },
      helpCenterDraft: generateHelpCenterNote(this.policy, enrolledFleetEstimate),
      nodes: sortedNodes,
      catalog: SIGNAL_CATALOG,
      auditLogs: this.auditLogs.slice(0, 30),
    };
  }
}
