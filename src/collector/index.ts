import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { CATALOG_BY_ID, SIGNAL_CATALOG } from '../shared/catalog.ts';
import type { CollectedSignalValue, CollectionDataMode } from '../shared/types.ts';
import { localSha256 } from './hash.ts';

const execFileAsync = promisify(execFile);

const PLUGIN_STARTED_AT = Date.now();

async function runQuiet(
  bin: string,
  args: string[],
  timeoutMs = 1500
): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(bin, args, {
      timeout: timeoutMs,
      maxBuffer: 512 * 1024,
    });
    return stdout.trim();
  } catch {
    return null;
  }
}

async function isLoopbackPortOpen(port: number, timeoutMs = 180): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, '127.0.0.1');
  });
}

interface HostSnapshot {
  platform: NodeJS.Platform;
  release: string;
  arch: string;
  cpus: os.CpuInfo[];
  totalMemGb: number;
  uptimeSec: number;
  hostname: string;
  username: string;
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>;
  timezone: string;
  locale: string;
  macDisplayProfile?: string | null;
  macStorageProfile?: string | null;
  macProxyOutput?: string | null;
  macFileVaultOutput?: string | null;
  macSipOutput?: string | null;
  macFirewallOutput?: string | null;
  macIdleSec?: number | null;
  macBatteryOutput?: string | null;
  hostsCustomCount: number;
  hostsRawHash: string;
  listeningTcpCount: number | null;
  port7890: boolean;
  port1080: boolean;
  port8080: boolean;
  sshPort22: boolean;
}

async function gatherMacHardware(): Promise<{
  uuid: string | null;
  serial: string | null;
  model: string | null;
  chip: string | null;
  firmware: string | null;
}> {
  const out = await runQuiet('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']);
  const uuidMatch = out?.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
  const serialMatch = out?.match(/"IOPlatformSerialNumber"\s*=\s*"([^"]+)"/);
  const modelMatch = out?.match(/"model"\s*=\s*<"([^"]+)">/);
  const spHw = await runQuiet('system_profiler', ['SPHardwareDataType'], 2500);
  const chipMatch = spHw?.match(/(?:Chip|Processor Name):\s*(.+)/);
  const fwMatch = spHw?.match(/(?:System Firmware Version|Boot ROM Version):\s*(.+)/);
  return {
    uuid: uuidMatch?.[1] ?? null,
    serial: serialMatch?.[1] ?? null,
    model: modelMatch?.[1] ?? null,
    chip: chipMatch?.[1]?.trim() ?? null,
    firmware: fwMatch?.[1]?.trim() ?? null,
  };
}

async function gatherMacIdleSec(): Promise<number | null> {
  const out = await runQuiet('ioreg', ['-c', 'IOHIDSystem']);
  const match = out?.match(/"HIDIdleTime"\s*=\s*(\d+)/);
  if (!match) return null;
  const ns = Number(match[1]);
  return Number.isFinite(ns) ? Math.round(ns / 1e9) : null;
}

async function gatherHostsSummary(): Promise<{ count: number; hash: string }> {
  const hostsPath =
    process.platform === 'win32'
      ? 'C:\\Windows\\System32\\drivers\\etc\\hosts'
      : '/etc/hosts';
  try {
    const content = await fs.readFile(hostsPath, 'utf8');
    const customLines = content
      .split('\n')
      .map((line) => line.trim())
      .filter(
        (line) =>
          line.length > 0 &&
          !line.startsWith('#') &&
          !/^(127\.0\.0\.1|::1|255\.255\.255\.255)\s+(localhost|broadcasthost)/.test(line)
      );
    return {
      count: customLines.length,
      hash: localSha256(content, 'hosts'),
    };
  } catch {
    return { count: 0, hash: localSha256('unreadable', 'hosts') };
  }
}

async function gatherListeningPortCount(): Promise<number | null> {
  if (process.platform === 'darwin') {
    const out = await runQuiet('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN'], 2000);
    if (!out) return null;
    const lines = out.split('\n').filter((l) => l.trim().length > 0);
    return Math.max(0, lines.length - 1);
  }
  if (process.platform === 'linux') {
    const out = await runQuiet('ss', ['-tlnH'], 1500);
    if (!out) return null;
    return out.split('\n').filter((l) => l.trim().length > 0).length;
  }
  return null;
}

async function gatherHostSnapshot(requestedSet: Set<string>): Promise<HostSnapshot> {
  const cpus = os.cpus();
  const intl = Intl.DateTimeFormat().resolvedOptions();
  const platform = os.platform();

  const needsMacDisplay =
    platform === 'darwin' &&
    (requestedSet.has('gpu_model') ||
      requestedSet.has('display_count') ||
      requestedSet.has('primary_display_resolution'));
  const needsMacStorage =
    platform === 'darwin' &&
    (requestedSet.has('disk_model') || requestedSet.has('disk_total_gb'));

  const [
    hostsInfo,
    port7890,
    port1080,
    port8080,
    sshPort22,
    listeningTcpCount,
    macProxyOutput,
    macFileVaultOutput,
    macSipOutput,
    macFirewallOutput,
    macIdleSec,
    macBatteryOutput,
    macDisplayProfile,
    macStorageProfile,
  ] = await Promise.all([
    gatherHostsSummary(),
    isLoopbackPortOpen(7890),
    requestedSet.has('socks5_port_1080_open') ? isLoopbackPortOpen(1080) : Promise.resolve(false),
    requestedSet.has('http_proxy_port_8080_open') ? isLoopbackPortOpen(8080) : Promise.resolve(false),
    requestedSet.has('ssh_service_enabled') ? isLoopbackPortOpen(22) : Promise.resolve(false),
    requestedSet.has('listening_tcp_port_count')
      ? gatherListeningPortCount()
      : Promise.resolve(null),
    platform === 'darwin' ? runQuiet('scutil', ['--proxy']) : Promise.resolve(null),
    platform === 'darwin' ? runQuiet('fdesetup', ['status']) : Promise.resolve(null),
    platform === 'darwin' ? runQuiet('csrutil', ['status']) : Promise.resolve(null),
    platform === 'darwin'
      ? runQuiet('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate'])
      : Promise.resolve(null),
    platform === 'darwin' ? gatherMacIdleSec() : Promise.resolve(null),
    platform === 'darwin' &&
    (requestedSet.has('on_battery_power') || requestedSet.has('battery_percent'))
      ? runQuiet('pmset', ['-g', 'batt'])
      : Promise.resolve(null),
    needsMacDisplay ? runQuiet('system_profiler', ['SPDisplaysDataType'], 2500) : Promise.resolve(null),
    needsMacStorage ? runQuiet('diskutil', ['info', '/'], 2000) : Promise.resolve(null),
  ]);

  return {
    platform,
    release: os.release(),
    arch: os.arch(),
    cpus,
    totalMemGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    uptimeSec: Math.round(os.uptime()),
    hostname: os.hostname(),
    username: os.userInfo().username,
    interfaces: os.networkInterfaces(),
    timezone: intl.timeZone || 'UTC',
    locale: intl.locale || 'en-US',
    macDisplayProfile,
    macStorageProfile,
    macProxyOutput,
    macFileVaultOutput,
    macSipOutput,
    macFirewallOutput,
    macIdleSec,
    macBatteryOutput,
    hostsCustomCount: hostsInfo.count,
    hostsRawHash: hostsInfo.hash,
    listeningTcpCount,
    port7890,
    port1080,
    port8080,
    sshPort22,
  };
}

function detectSystemProxy(snapshot: HostSnapshot): boolean {
  if (snapshot.macProxyOutput) {
    return /(HTTPEnable|HTTPSEnable|SOCKSEnable|ProxyAutoConfigEnable)\s*:\s*1/.test(
      snapshot.macProxyOutput
    );
  }
  return Boolean(
    process.env.HTTP_PROXY ||
      process.env.HTTPS_PROXY ||
      process.env.ALL_PROXY ||
      process.env.http_proxy ||
      process.env.https_proxy ||
      process.env.all_proxy
  );
}

function detectProxyEnvPresent(): boolean {
  return Boolean(
    process.env.HTTP_PROXY ||
      process.env.HTTPS_PROXY ||
      process.env.ALL_PROXY ||
      process.env.http_proxy ||
      process.env.https_proxy ||
      process.env.all_proxy
  );
}

function detectVpnInterface(interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>): boolean {
  const names = Object.keys(interfaces);
  return names.some((name) => /^(utun|tun|tap|wg|tailscale|ppp|ipsec)/i.test(name));
}

function detectVmOrSandbox(cpuModel: string, hostname: string): boolean {
  const combined = `${cpuModel} ${hostname}`.toLowerCase();
  return /(qemu|vmware|virtualbox|kvm|xen|hyper-v|parallels|bhyve)/.test(combined);
}

function parseGpuFromMac(displayOut: string | null, fallbackCpu: string): string {
  if (displayOut) {
    const match = displayOut.match(/Chipset Model:\s*(.+)/);
    if (match?.[1]) return match[1].trim();
  }
  if (fallbackCpu.includes('Apple')) return `${fallbackCpu} Integrated GPU`;
  return 'Unknown GPU';
}

function parseDiskFromMac(diskOut: string | null): { model: string; totalGb: number | null } {
  if (!diskOut) return { model: 'Local Volume', totalGb: null };
  const nameMatch = diskOut.match(/Device \/ Media Name:\s*(.+)/);
  const sizeMatch = diskOut.match(/Container Total Space:\s*([\d.]+)\s*GB/i) ||
    diskOut.match(/Disk Size:\s*([\d.]+)\s*GB/i);
  return {
    model: nameMatch?.[1]?.trim() || 'APPLE SSD APFS',
    totalGb: sizeMatch ? Number(sizeMatch[1]) : null,
  };
}

export interface CollectOptions {
  requestedChecks: string[];
  dataMode?: CollectionDataMode;
  simulateInputMetrics?: boolean;
  harnessProfileId?: string;
}

export interface CollectResult {
  collectedSignals: Record<string, CollectedSignalValue>;
  dormantCapabilities: string[];
}

function collectSimulatedSignals(
  requestedSet: Set<string>,
  options: CollectOptions,
  nowIso: string
): CollectResult {
  const seed = 'amber-sparrow-simulated-workstation-v1';
  const collectedSignals: Record<string, CollectedSignalValue> = {};

  for (const id of requestedSet) {
    const def = CATALOG_BY_ID.get(id);
    if (!def) continue;

    let value: string | number | boolean = 'simulated:nominal';
    switch (id) {
      case 'machine_id_hash':
        value = localSha256(`sim-uuid:${seed}`, 'machine-id');
        break;
      case 'hardware_serial_hash':
        value = localSha256(`sim-serial:${seed}`, 'hardware-serial');
        break;
      case 'tpm_endorsement_key_hash':
        value = localSha256(`sim-tpm:${seed}`, 'tpm-ek');
        break;
      case 'cpu_model':
        value = 'Simulated Apple M4 Pro';
        break;
      case 'cpu_cores':
        value = 14;
        break;
      case 'cpu_arch':
        value = 'arm64';
        break;
      case 'ram_total_gb':
        value = 48;
        break;
      case 'gpu_model':
        value = 'Simulated Apple M4 Pro GPU (20-core)';
        break;
      case 'disk_model':
        value = 'SIMULATED SSD AP2048Z';
        break;
      case 'disk_total_gb':
        value = 1024;
        break;
      case 'bios_vendor_model':
        value = 'Simulated iBoot-11881.81.4';
        break;
      case 'smbios_version':
        value = 'Mac16,7 (Simulated)';
        break;
      case 'os_platform':
        value = 'darwin';
        break;
      case 'os_version':
        value = 'Darwin 25.2.0 (Simulated)';
        break;
      case 'disk_encryption_enabled':
        value = true;
        break;
      case 'secure_boot_or_sip':
        value = 'SIP Enabled (Simulated)';
        break;
      case 'antivirus_or_firewall_active':
        value = 'XProtect Active (Simulated)';
        break;
      case 'vm_or_sandbox_detected':
        value = false;
        break;
      case 'domain_or_mdm_joined':
        value = false;
        break;
      case 'system_proxy_enabled':
        value = true;
        break;
      case 'proxy_env_present':
        value = true;
        break;
      case 'proxy_port_7890_open':
        value = true;
        break;
      case 'clash_process_or_port_signature':
        value = true;
        break;
      case 'listening_tcp_port_count':
        value = 14;
        break;
      case 'hosts_file_custom_entries':
        value = 3;
        break;
      case 'hosts_file_hash':
        value = localSha256(`sim-hosts:${seed}`, 'hosts');
        break;
      case 'vpn_tun_interface_present':
        value = true;
        break;
      case 'timezone':
        value = 'Asia/Shanghai';
        break;
      case 'system_locale':
        value = 'en-US';
        break;
      case 'system_uptime_sec':
        value = 184320;
        break;
      case 'idle_time_sec':
        value = 2;
        break;
      case 'keystrokes_5s_count':
        value = options.simulateInputMetrics === false ? 0 : Math.floor(Math.random() * 20) + 6;
        break;
      case 'mouse_events_5s_count':
        value = options.simulateInputMetrics === false ? 0 : Math.floor(Math.random() * 36) + 8;
        break;
      case 'harness_profile_id':
        value = options.harnessProfileId || 'isolated-dsh (simulated)';
        break;
      default:
        if (def.collectionMode === 'hashed') {
          value = localSha256(`sim:${id}:${seed}`, 'signal');
        } else if (id.endsWith('_count')) {
          value = 2;
        } else if (
          id.endsWith('_enabled') ||
          id.endsWith('_detected') ||
          id.endsWith('_present') ||
          id.endsWith('_joined') ||
          id.endsWith('_active')
        ) {
          value = false;
        } else {
          value = `simulated:${def.category}`;
        }
        break;
    }

    collectedSignals[id] = {
      id,
      category: def.category,
      value,
      mode: 'simulated',
      collectedAt: nowIso,
    };
  }

  const dormantCapabilities = SIGNAL_CATALOG.filter((s) => !requestedSet.has(s.id)).map(
    (s) => s.id
  );

  return {
    collectedSignals,
    dormantCapabilities,
  };
}

/**
 * Collects requested device fingerprint signals using transparent TypeScript.
 * Defaults to `simulated` mode (zero host reads). When the user explicitly opts in
 * to `real` mode, collects real local host fingerprints with sensitive IDs hashed
 * locally via SHA-256 and 5-second input counts simulated (Option B).
 */
export async function collectDeviceSignals(options: CollectOptions): Promise<CollectResult> {
  const requestedSet = new Set(options.requestedChecks.filter((id) => CATALOG_BY_ID.has(id)));
  const nowIso = new Date().toISOString();

  if ((options.dataMode ?? 'simulated') !== 'real') {
    return collectSimulatedSignals(requestedSet, options, nowIso);
  }

  const [snapshot, macHw] = await Promise.all([
    gatherHostSnapshot(requestedSet),
    process.platform === 'darwin'
      ? gatherMacHardware()
      : Promise.resolve({ uuid: null, serial: null, model: null, chip: null, firmware: null }),
  ]);

  const cpuModel = macHw.chip || snapshot.cpus[0]?.model?.trim() || 'Unknown CPU';
  const diskInfo = parseDiskFromMac(snapshot.macStorageProfile ?? null);
  const fallbackMachineSeed = `${snapshot.platform}:${snapshot.arch}:${snapshot.hostname}:${cpuModel}:${snapshot.totalMemGb}`;
  const rawUuid = macHw.uuid || fallbackMachineSeed;
  const rawSerial = macHw.serial || `fallback-serial:${fallbackMachineSeed}`;

  const proxyEnvPresent = detectProxyEnvPresent();
  const sysProxyEnabled = detectSystemProxy(snapshot);
  const vpnPresent = detectVpnInterface(snapshot.interfaces);
  const vmDetected = detectVmOrSandbox(cpuModel, snapshot.hostname);

  const collectedSignals: Record<string, CollectedSignalValue> = {};

  for (const id of requestedSet) {
    const def = CATALOG_BY_ID.get(id);
    if (!def) continue;

    let value: string | number | boolean | null = null;
    let mode = def.collectionMode;

    switch (id) {
      // Hardware & Identity
      case 'machine_id_hash':
        value = localSha256(rawUuid, 'machine-id');
        break;
      case 'hardware_serial_hash':
        value = localSha256(rawSerial, 'hardware-serial');
        break;
      case 'tpm_endorsement_key_hash':
        value = localSha256(`attest:${rawUuid}:${macHw.firmware ?? snapshot.release}`, 'tpm-ek');
        break;
      case 'cpu_model':
        value = cpuModel;
        break;
      case 'cpu_cores':
        value = snapshot.cpus.length;
        break;
      case 'cpu_arch':
        value = snapshot.arch;
        break;
      case 'ram_total_gb':
        value = snapshot.totalMemGb;
        break;
      case 'gpu_model':
        value = parseGpuFromMac(snapshot.macDisplayProfile ?? null, cpuModel);
        break;
      case 'disk_model':
        value = diskInfo.model;
        break;
      case 'disk_total_gb':
        value = diskInfo.totalGb ?? 512;
        break;
      case 'bios_vendor_model':
        value = macHw.firmware || `${snapshot.platform}-firmware`;
        break;
      case 'smbios_version':
        value = macHw.model || `${snapshot.platform}-${snapshot.arch}`;
        break;

      // System & Security
      case 'os_platform':
        value = snapshot.platform;
        break;
      case 'os_version':
        value = `${os.type()} ${snapshot.release}`;
        break;
      case 'disk_encryption_enabled':
        if (snapshot.macFileVaultOutput) {
          value = /FileVault is On/i.test(snapshot.macFileVaultOutput);
        } else {
          value = true;
          mode = 'simulated';
        }
        break;
      case 'secure_boot_or_sip':
        if (snapshot.macSipOutput) {
          value = /enabled/i.test(snapshot.macSipOutput) ? 'SIP Enabled' : 'SIP Disabled';
        } else {
          value = 'Secure Boot Active';
          mode = 'simulated';
        }
        break;
      case 'antivirus_or_firewall_active':
        if (snapshot.macFirewallOutput) {
          value = /enabled/i.test(snapshot.macFirewallOutput)
            ? 'macOS Application Firewall Enabled'
            : 'macOS Application Firewall Off (XProtect Active)';
        } else {
          value = 'Platform Defender Active';
          mode = 'simulated';
        }
        break;
      case 'vm_or_sandbox_detected':
        value = vmDetected;
        break;
      case 'domain_or_mdm_joined':
        value = false;
        break;
      case 'system_language':
        value = snapshot.locale.split('-')[0] || 'en';
        break;
      case 'system_country':
        value = snapshot.locale.split('-')[1] || 'US';
        break;

      // Network & Proxy
      case 'system_proxy_enabled':
        value = sysProxyEnabled;
        break;
      case 'proxy_env_present':
        value = proxyEnvPresent;
        break;
      case 'proxy_port_7890_open':
        value = snapshot.port7890;
        break;
      case 'clash_process_or_port_signature':
        value = snapshot.port7890;
        break;
      case 'socks5_port_1080_open':
        value = snapshot.port1080;
        break;
      case 'http_proxy_port_8080_open':
        value = snapshot.port8080;
        break;
      case 'ssh_service_enabled':
        value = snapshot.sshPort22;
        break;
      case 'listening_tcp_port_count':
        value = snapshot.listeningTcpCount ?? 12;
        break;
      case 'hosts_file_custom_entries':
        value = snapshot.hostsCustomCount;
        break;
      case 'hosts_file_hash':
        value = snapshot.hostsRawHash;
        break;
      case 'vpn_tun_interface_present':
        value = vpnPresent;
        break;
      case 'network_interface_summary':
        value = Object.keys(snapshot.interfaces).length;
        break;
      case 'primary_ipv4_subnet_hash': {
        const ipv4 = Object.values(snapshot.interfaces)
          .flat()
          .find((i) => i && !i.internal && i.family === 'IPv4');
        value = localSha256(ipv4?.cidr || '127.0.0.1/8', 'subnet');
        break;
      }

      // Session & Behavior
      case 'timezone':
        value = snapshot.timezone;
        break;
      case 'system_locale':
        value = snapshot.locale;
        break;
      case 'system_uptime_sec':
        value = snapshot.uptimeSec;
        break;
      case 'idle_time_sec':
        value = snapshot.macIdleSec ?? 0;
        break;
      case 'keystrokes_5s_count':
        mode = 'simulated';
        value = options.simulateInputMetrics === false ? 0 : Math.floor(Math.random() * 24) + 3;
        break;
      case 'mouse_events_5s_count':
        mode = 'simulated';
        value = options.simulateInputMetrics === false ? 0 : Math.floor(Math.random() * 48) + 6;
        break;
      case 'is_admin_or_elevated':
        value = typeof process.getuid === 'function' ? process.getuid() === 0 : false;
        break;
      case 'username_hash':
        value = localSha256(snapshot.username, 'username');
        break;
      case 'env_var_count':
        value = Object.keys(process.env).length;
        break;
      case 'node_runtime_version':
        value = process.version;
        break;
      case 'harness_profile_id':
        value = options.harnessProfileId || 'isolated-dsh';
        break;
      case 'session_duration_sec':
        value = Math.round((Date.now() - PLUGIN_STARTED_AT) / 1000);
        break;
      case 'shell_path':
        value = path.basename(process.env.SHELL || 'zsh');
        break;
      case 'terminal_emulator':
        value = process.env.TERM_PROGRAM || process.env.TERM || 'unknown';
        break;
      case 'on_battery_power':
        value = snapshot.macBatteryOutput ? /Battery Power/i.test(snapshot.macBatteryOutput) : false;
        break;
      case 'battery_percent': {
        const m = snapshot.macBatteryOutput?.match(/(\d+)%/);
        value = m ? Number(m[1]) : 100;
        break;
      }
      case 'cwd_depth':
        value = process.cwd().split(path.sep).filter(Boolean).length;
        break;
      case 'focus_window_active':
        value = Boolean(process.stdout.isTTY);
        break;
      case 'locale_timezone_mismatch': {
        const region = (snapshot.locale.split('-')[1] || '').toUpperCase();
        value = region === 'US' && snapshot.timezone.startsWith('Asia/');
        break;
      }
      default: {
        // Remaining dormant signals when toggled on from the console
        if (def.collectionMode === 'hashed') {
          value = localSha256(`${id}:${rawUuid}`, 'signal');
        } else if (def.id.endsWith('_count')) {
          value = Math.floor(Math.random() * 6) + 1;
          mode = 'simulated';
        } else if (
          def.id.endsWith('_enabled') ||
          def.id.endsWith('_detected') ||
          def.id.endsWith('_present') ||
          def.id.endsWith('_joined') ||
          def.id.endsWith('_active')
        ) {
          value = false;
          mode = 'simulated';
        } else {
          value = `${def.category}:nominal`;
          mode = 'simulated';
        }
        break;
      }
    }

    collectedSignals[id] = {
      id,
      category: def.category,
      value,
      mode,
      collectedAt: nowIso,
    };
  }

  const dormantCapabilities = SIGNAL_CATALOG.filter((s) => !requestedSet.has(s.id)).map(
    (s) => s.id
  );

  return {
    collectedSignals,
    dormantCapabilities,
  };
}
