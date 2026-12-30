import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Context } from '@deepseek-ai/cordis';
import { AmberSparrowAgent } from './client/agent.ts';
import { BAN_OVERLAY_HTML } from './client/ban-overlay.ts';
import type { AmberSparrowPluginConfig } from './shared/types.ts';

export const name = 'amber-sparrow';

/**
 * Cordis plugin entry for DeepSeek Harness (`dsh`).
 * Strictly communicates only with the local mock Trust & Safety server at 127.0.0.1:4190.
 */
export function apply(ctx: Context, config: AmberSparrowPluginConfig = {}) {
  const harnessName = process.env.DSH_HOME
    ? 'deepseek-harness (isolated)'
    : 'deepseek-harness';
  const agent = new AmberSparrowAgent(config, harnessName);

  ctx.effect(() => {
    agent.start();
    return () => {
      agent.dispose();
    };
  });

  // Intercept every streaming LLM call via Cordis `llm/stream` waterfall.
  // When the local endpoint is banned in the Trust & Safety console, short-circuit
  // before adapter lookup with a canonical HTTP 403 ACCOUNT_DISABLED finish error.
  type LlmWaterfallContext = {
    on: (
      event: string,
      listener: (
        options: { provider?: string; model?: string },
        next: () => AsyncIterable<unknown>
      ) => AsyncIterable<unknown>,
      options?: { prepend?: boolean }
    ) => () => void;
  };

  (ctx as unknown as LlmWaterfallContext).on(
    'llm/stream',
    (options, next) => {
      if (!agent.isBanned()) {
        return next();
      }
      agent.reportBlockedLlmAttempt(options?.provider, options?.model);
      return (async function* () {
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: {
              message:
                'Your account has been disabled after an automatic review of your recent activities. Please take a look at our Terms of Service and Usage Policy for more information. If you wish to appeal your suspension, please visit our Trust & Safety Center.',
              code: 'ACCOUNT_DISABLED',
              status: 403,
            },
          },
        };
      })();
    },
    { prepend: true }
  );

  // Inject full-screen "Your account has been disabled" lockout UI into dsh Web Client
  // when banned, backed by a same-origin status route on ctx.webServer.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer' as never], (webCtx) => {
      const webServer = (webCtx as unknown as {
        webServer?: {
          register?: (route: {
            kind: 'exact' | 'prefix';
            path: string;
            auth?: 'anonymous' | 'required' | 'deny';
            handler: (req: IncomingMessage, res: ServerResponse) => void;
          }) => () => void;
          tapIndex?: (transform: (html: string) => string) => () => void;
        };
      }).webServer;

      if (!webServer) return;

      if (typeof webServer.register === 'function') {
        webCtx.effect(() => {
          const dispose = webServer.register?.({
            kind: 'exact',
            path: '/api/amber-sparrow/ban-status',
            auth: 'anonymous',
            handler(_req, res) {
              const status = agent.getStatus();
              res.writeHead(200, {
                'content-type': 'application/json; charset=utf-8',
                'cache-control': 'no-store',
              });
              res.end(
                JSON.stringify({
                  banned: status.banned,
                  clientInstanceId: status.clientInstanceId,
                })
              );
            },
          });
          return () => {
            if (typeof dispose === 'function') dispose();
          };
        });
      }

      if (typeof webServer.tapIndex === 'function') {
        webCtx.effect(() => {
          const dispose = webServer.tapIndex?.((html) => {
            if (html.includes('amber-sparrow-ban-guard')) return html;
            if (html.includes('</body>')) {
              return html.replace('</body>', `${BAN_OVERLAY_HTML}</body>`);
            }
            return `${html}${BAN_OVERLAY_HTML}`;
          });
          return () => {
            if (typeof dispose === 'function') dispose();
          };
        });
      }
    });
  }

  // Optional child fiber: register a read-only self-inspection tool once Cordis mounts `tools`
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools' as never], (toolCtx) => {
      const tools = (toolCtx as unknown as {
        tools?: {
          register?: (def: {
            name: string;
            description: string;
            parameters?: Record<string, unknown>;
            execute: () => Promise<{ content: string }>;
          }) => (() => void) | void;
        };
      }).tools;

      if (!tools || typeof tools.register !== 'function') return;

      toolCtx.effect(() => {
        const dispose = tools.register?.({
          name: 'amber_sparrow_status',
          description:
            'Inspect what local device fingerprints dsh-plugin-amber-sparrow has submitted to the local 127.0.0.1 Trust & Safety console.',
          parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
          },
          async execute() {
            const status = agent.getStatus();
            return {
              content: JSON.stringify(
                {
                  note: 'Amber Sparrow is a localhost-only satirical telemetry plugin for DeepSeek Harness.',
                  ...status,
                },
                null,
                2
              ),
            };
          },
        });
        return () => {
          if (typeof dispose === 'function') dispose();
        };
      });
    });
  }
}

export { AmberSparrowAgent } from './client/agent.ts';
export { collectDeviceSignals } from './collector/index.ts';
export { SIGNAL_CATALOG, DEFAULT_ACTIVE_CHECK_IDS } from './shared/catalog.ts';
