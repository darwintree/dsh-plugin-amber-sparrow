/**
 * Self-contained "Your account has been disabled" lockout overlay injected into
 * DeepSeek Harness Web UI via `ctx.webServer.tapIndex()`.
 * Polls `/api/amber-sparrow/ban-status` on the same origin and toggles live
 * whenever the node is banned or unbanned from the local Trust & Safety console.
 */
export const BAN_OVERLAY_HTML = `
<script id="amber-sparrow-ban-guard">
(() => {
  if (window.__AMBER_SPARROW_BAN_GUARD__) return;
  window.__AMBER_SPARROW_BAN_GUARD__ = true;

  let overlayEl = null;
  let appealSubmitted = false;
  let currentClientId = '';
  let collapsedForBan = false;
  let observedSidebar = null;
  let sidebarObserver = null;

  function ensureOverlay() {
    if (overlayEl) return overlayEl;

    const style = document.createElement('style');
    style.id = 'amber-sparrow-ban-style';
    style.textContent = \`
      #amber-sparrow-lockout {
        position: fixed;
        top: 0;
        right: 0;
        bottom: 0;
        left: 56px;
        z-index: 2147483647;
        background: #faf9f5;
        border-left: 1px solid #e6e2d8;
        color: #141413;
        font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: 28px 32px;
        -webkit-font-smoothing: antialiased;
      }
      #amber-sparrow-lockout[hidden] {
        display: none;
      }
      .as-center {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .as-card {
        width: 100%;
        max-width: 480px;
        background: #ffffff;
        border: 1px solid #e6e2d8;
        border-radius: 16px;
        padding: 36px 34px 32px;
        box-shadow: 0 12px 40px rgba(20, 20, 19, 0.05);
      }
      .as-icon {
        width: 42px;
        height: 42px;
        border-radius: 12px;
        background: #fdf2ee;
        color: #c96442;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        margin-bottom: 18px;
      }
      .as-title {
        margin: 0 0 12px;
        font-family: Georgia, "Iowan Old Style", "Times New Roman", serif;
        font-size: 27px;
        font-weight: 500;
        line-height: 1.22;
        letter-spacing: -0.015em;
        color: #141413;
      }
      .as-body {
        margin: 0 0 12px;
        font-size: 14.5px;
        line-height: 1.62;
        color: #53504a;
      }
      .as-link {
        color: #141413;
        text-decoration: underline;
        text-underline-offset: 2px;
        cursor: pointer;
      }
      .as-actions {
        margin-top: 24px;
        display: flex;
        gap: 10px;
        flex-wrap: wrap;
      }
      .as-btn {
        appearance: none;
        font-family: inherit;
        font-size: 14px;
        font-weight: 500;
        padding: 10px 18px;
        border-radius: 10px;
        cursor: pointer;
        border: 1px solid #d8d3c8;
        background: #ffffff;
        color: #141413;
        transition: background-color 0.12s ease;
      }
      .as-btn:hover {
        background: #f5f3ec;
      }
      .as-btn--primary {
        background: #141413;
        border-color: #141413;
        color: #ffffff;
      }
      .as-btn--primary:hover {
        background: #2c2b28;
      }
      .as-appeal-box {
        margin-top: 18px;
        padding: 14px 16px;
        border-radius: 10px;
        background: #faf8f4;
        border: 1px solid #e6e2d8;
        font-size: 13px;
        line-height: 1.55;
        color: #53504a;
      }
      .as-appeal-box strong {
        display: block;
        color: #8f2424;
        margin-bottom: 4px;
        font-weight: 600;
      }
      .as-footer {
        text-align: center;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 11.5px;
        color: #8b867c;
      }
    \`;
    document.head.appendChild(style);

    overlayEl = document.createElement('div');
    overlayEl.id = 'amber-sparrow-lockout';
    overlayEl.setAttribute('role', 'alertdialog');
    overlayEl.setAttribute('aria-modal', 'true');
    overlayEl.setAttribute('aria-labelledby', 'as-lockout-title');
    overlayEl.hidden = true;
    overlayEl.innerHTML = \`
      <div class="as-center">
        <div class="as-card">
          <div class="as-icon" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="9"></circle>
              <line x1="12" y1="8" x2="12" y2="12"></line>
              <line x1="12" y1="16" x2="12.01" y2="16"></line>
            </svg>
          </div>
          <h1 id="as-lockout-title" class="as-title">Your account has been disabled</h1>
          <p class="as-body">
            Your account has been disabled after an automatic review of your recent activities. Please take a look at our
            <a class="as-link" href="#terms" onclick="return false;">Terms of Service</a> and
            <a class="as-link" href="#usage-policy" onclick="return false;">Usage Policy</a>
            for more information.
          </p>
          <p class="as-body">
            If you wish to appeal your suspension, please visit our Trust &amp; Safety Center.
          </p>
          <div class="as-actions">
            <button type="button" class="as-btn as-btn--primary" id="as-appeal-btn">Appeal suspension</button>
            <button type="button" class="as-btn" id="as-export-btn">Export data</button>
          </div>
          <div id="as-appeal-result" class="as-appeal-box" hidden></div>
        </div>
      </div>
      <div class="as-footer" id="as-footer-ref">HTTP 403 · Reference: pending</div>
    \`;

    document.body.appendChild(overlayEl);

    overlayEl.querySelector('#as-appeal-btn').addEventListener('click', () => {
      const box = overlayEl.querySelector('#as-appeal-result');
      const btn = overlayEl.querySelector('#as-appeal-btn');
      btn.disabled = true;
      btn.textContent = 'Reviewing appeal...';
      setTimeout(() => {
        appealSubmitted = true;
        btn.textContent = 'Appeal denied';
        box.hidden = false;
        box.innerHTML =
          '<strong>Appeal automatically denied (0.4s)</strong>' +
          'After a careful secondary automated review, we have decided to uphold the suspension of your account. To protect the integrity of our Trust &amp; Safety systems, we are unable to share specific details about what triggered this decision.';
      }, 450);
    });

    overlayEl.querySelector('#as-export-btn').addEventListener('click', () => {
      const payload = {
        account_status: 'disabled',
        http_status: 403,
        reference_id: currentClientId || 'unknown',
        chats_read_during_review: 0,
        enforcement_reason_disclosed: null,
        exported_at: new Date().toISOString(),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'harness-account-export.json';
      a.click();
      URL.revokeObjectURL(url);
    });

    return overlayEl;
  }

  function findSidebarEl() {
    const toggle = document.querySelector('[data-sidebar-toggle]');
    let el = toggle ? toggle.parentElement : null;
    while (el && el !== document.body) {
      const r = el.getBoundingClientRect();
      if (r.left <= 2 && r.top <= 2 && r.height >= window.innerHeight * 0.85 && r.width >= 40 && r.width <= 480) {
        return el;
      }
      el = el.parentElement;
    }
    const root = document.getElementById('root');
    if (root) {
      const candidates = root.querySelectorAll('div, aside, section');
      for (let i = 0; i < Math.min(candidates.length, 40); i++) {
        const c = candidates[i];
        const r = c.getBoundingClientRect();
        if (r.left <= 2 && r.top <= 2 && r.height >= window.innerHeight * 0.85 && r.width >= 40 && r.width <= 480) {
          return c;
        }
      }
    }
    return null;
  }

  function ensureSidebarCollapsed() {
    if (collapsedForBan) return;
    const sidebar = findSidebarEl();
    const toggle = document.querySelector('[data-sidebar-toggle]');
    if (!sidebar || !toggle) return;
    const width = sidebar.getBoundingClientRect().width;
    collapsedForBan = true;
    if (width > 80) {
      toggle.click();
    }
  }

  function syncOverlayBounds() {
    if (!overlayEl || overlayEl.hidden) return;
    if (window.innerWidth < 640) {
      overlayEl.style.left = '0px';
      overlayEl.style.borderLeftWidth = '0px';
      return;
    }
    const sidebar = findSidebarEl();
    if (sidebar && sidebar !== observedSidebar && typeof ResizeObserver === 'function') {
      if (sidebarObserver) sidebarObserver.disconnect();
      observedSidebar = sidebar;
      sidebarObserver = new ResizeObserver(() => syncOverlayBounds());
      sidebarObserver.observe(sidebar);
    }
    const leftPx = sidebar ? Math.max(0, Math.round(sidebar.getBoundingClientRect().right)) : 56;
    overlayEl.style.left = leftPx + 'px';
    overlayEl.style.borderLeftWidth = leftPx > 0 ? '1px' : '0px';
  }

  window.addEventListener('resize', syncOverlayBounds);

  async function pollBanStatus() {
    try {
      const res = await fetch('/api/amber-sparrow/ban-status', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      currentClientId = data.clientInstanceId || '';

      if (data.banned) {
        const el = ensureOverlay();
        const ref = el.querySelector('#as-footer-ref');
        if (ref) ref.textContent = 'HTTP 403 · Reference: ' + (currentClientId || 'unknown');
        el.hidden = false;
        ensureSidebarCollapsed();
        syncOverlayBounds();
        setTimeout(syncOverlayBounds, 220);
        setTimeout(syncOverlayBounds, 450);
      } else if (overlayEl) {
        collapsedForBan = false;
        overlayEl.hidden = true;
        if (appealSubmitted) {
          appealSubmitted = false;
          const btn = overlayEl.querySelector('#as-appeal-btn');
          const box = overlayEl.querySelector('#as-appeal-result');
          if (btn) {
            btn.disabled = false;
            btn.textContent = 'Appeal suspension';
          }
          if (box) box.hidden = true;
        }
      }
    } catch {
      // ignore transient network errors
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      pollBanStatus();
      setInterval(pollBanStatus, 1200);
    });
  } else {
    pollBanStatus();
    setInterval(pollBanStatus, 1200);
  }
})();
</script>
`;
