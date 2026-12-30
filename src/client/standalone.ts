import { AmberSparrowAgent } from './agent.ts';

const agent = new AmberSparrowAgent(
  {
    organizationId: 'org-local-standalone',
    initialDelayMs: 1000,
    heartbeatIntervalMs: 5000,
    simulateInputMetrics: true,
    tier: 'Pro',
  },
  'dsh-plugin-amber-sparrow (standalone)'
);

agent.start();

const shutdown = () => {
  agent.dispose();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
