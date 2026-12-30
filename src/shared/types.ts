export type SignalCategory =
  | 'hardware_identity'
  | 'system_security'
  | 'network_proxy'
  | 'session_behavior';

export type SignalCollectionMode = 'real' | 'hashed' | 'simulated';

export type CollectionDataMode = 'simulated' | 'real';

export interface SignalDefinition {
  id: string;
  label: string;
  category: SignalCategory;
  defaultActive: boolean;
  collectionMode: SignalCollectionMode;
  rationale: string;
}

export interface CollectedSignalValue {
  id: string;
  category: SignalCategory;
  value: string | number | boolean | null;
  mode: SignalCollectionMode;
  collectedAt: string;
}

export interface DeviceCheckGrant {
  grantId: string;
  enrolled: boolean;
  experimentStatus: 'active' | 'concluded';
  accountBanned?: boolean;
  banReason?: string | null;
  cohortReason: string;
  requestedChecks: string[];
  issuedAt: string;
  expiresAt: string;
}

export interface TelemetrySubmission {
  grantId: string;
  organizationId: string;
  clientInstanceId: string;
  clientVersion: string;
  harnessName: string;
  tier: 'Free' | 'Pro' | 'Max' | 'Ultra' | 'Team' | 'Enterprise' | 'API';
  platform: string;
  requestedCheckCount: number;
  capableCheckCount: number;
  collectedSignals: Record<string, CollectedSignalValue>;
  dormantCapabilities: string[];
  chatsRead: 0;
  documentsRead: 0;
  keystrokesTextRecorded: false;
  submittedAt: string;
}

export interface RiskAssessment {
  score: number; // 0 - 100
  classification:
    | 'Exempt (Enterprise MSA)'
    | 'Nominal Individual'
    | 'Elevated Reseller Likelihood'
    | 'Suspected Account Farm'
    | 'Device Disguise Indicator';
  flags: string[];
}

export interface FleetNode {
  id: string;
  isLocalLive: boolean;
  displayName: string;
  region: string;
  timezone: string;
  platform: string;
  tier: TelemetrySubmission['tier'];
  enrolled: boolean;
  banned: boolean;
  bannedAt: string | null;
  banReason: string | null;
  lastSeenAt: string;
  lastGrantId: string | null;
  requestedCheckCount: number;
  capableCheckCount: number;
  risk: RiskAssessment;
  signals: Record<string, CollectedSignalValue>;
  dormantCapabilities: string[];
  submissionHistoryCount: number;
}

export interface ConsolePolicy {
  experimentStatus: 'active' | 'concluded';
  enrollmentCapPercent: number;
  excludeEnterprise: boolean;
  excludeTeam: boolean;
  excludeApi: boolean;
  excludeGov: boolean;
  requestedChecks: string[];
  totalFleetSize: number;
  dataPurgedAt: string | null;
  lastGrantRevision: number;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'policy' | 'telemetry' | 'pr';
  message: string;
}

export interface AmberSparrowPluginConfig {
  organizationId?: string;
  initialDelayMs?: number;
  heartbeatIntervalMs?: number;
  dataMode?: CollectionDataMode;
  simulateInputMetrics?: boolean;
  tier?: TelemetrySubmission['tier'];
}
