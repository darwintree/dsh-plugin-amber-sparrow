# Bringing an Authentic Silicon Valley Fraud-Prevention Test to DeepSeek Harness

English | [中文](./README.zh.md)

Today, we are releasing **`dsh-plugin-amber-sparrow`**, bringing a complete local endpoint fraud-prevention test plugin and Trust & Safety fleet console to [DeepSeek Harness (`dsh`)](https://github.com/deepseek-ai/deepseek-harness). While open-source agent runtimes have advanced rapidly in capability and extensibility, a notable gap has remained in the endpoint Trust & Safety infrastructure standard across frontier commercial clients. Built in plain, source-available TypeScript, `dsh-plugin-amber-sparrow` delivers the full loop—a 136-signal host catalog, dynamic remote policy grants, and one-click account enforcement.

---

## Capability Comparison

To ensure parity with frontier industry practice, we benchmarked our implementation against a comparable fraud-prevention test conducted by an industry peer in December 2026:

| Capability | `dsh-plugin-amber-sparrow` | Industry Peer (Dec 2026 Test)\* |
| :--- | :--- | :--- |
| Shipped host signal catalog | **136** | **136** |
| Hardware & security chip IDs | Locally SHA-256 hashed before transmission (machine ID, hardware serial, TPM / Secure Enclave) | Locally hashed before transmission (machine ID, hardware serial, TPM public keys) |
| System & security posture | Collects OS version, disk encryption, Secure Boot / SIP, firewall / AV, and VM detection status | Collects OS version, disk encryption, Secure Boot, antivirus, and VM / disguise check status |
| Network & proxy indicators | Detects system proxy, proxy env presence, local proxy ports, listening ports, custom `/etc/hosts` count, and VPN interfaces | Detects system proxy, VPN / proxy indicators, listening ports, and `hosts` overrides |
| 5-second input activity | Counts keystrokes and mouse events over a 5-second window (simulated; no text or coordinates recorded) | Counts keystrokes and mouse events over a 5-second window (no typed text recorded) |
| Chats, code, or documents read | **0** (reads no conversations, code, or files) | **0** (publicly stated no chats or documents were read) |
| Delivery format | Distributed directly as plain TypeScript source | Shipped as an encrypted binary unlocked via remote token |
| Telemetry destination | Strictly confined to local loopback (`127.0.0.1`) | Remote telemetry servers |
| **User informed in advance?** | **Yes** — explicit opt-in; reports simulated device profiles by default, with optional local opt-in for real hashed host fingerprints | **No** — undisclosed prior to public reverse-engineering reports |

> \* **Note:** The industry peer's fraud-prevention test referenced above was active only between **December 15 and December 27, 2026** (reaching fewer than 10% of eligible personal desktop accounts). According to public disclosures, the test has since been **turned off**, its code has been **removed** in subsequent application updates, and it is **no longer in use**.

---

## Features

### 1. Endpoint Telemetry Plugin (`amber-sparrow`)

Connects to the local telemetry backend on startup and collects host fingerprints according to the server-issued manifest. All 136 signal capabilities are implemented in plain source code; simulated device profiles are reported by default, with optional local opt-in to real hashed fingerprints.

### 2. Local Trust & Safety Fleet Console

![Amber Sparrow Trust & Safety Fleet Console](./docs/screenshots/console-fleet.png)

Simulates fleet monitoring across roughly 15,000 endpoints locally, pinning your own `dsh` instance at the top as `LOCAL`. Supports adjusting the `<10%` cohort cap, toggling the 136-signal manifest, maintaining commercial contract exemptions, purging collected data (except where legally required), and generating a Help Center disclosure draft when concluding the test.

### 3. Remote Account Suspension (`Ban / Unban`)

![DeepSeek Harness Account Disabled Lockout Screen](./docs/screenshots/dsh-banned.png)

Clicking **Ban** on any non-exempt endpoint immediately halts `dsh` model inference and displays an *"Your account has been disabled"* screen in the workspace without disclosing the triggering reason, along with a 0.4-second auto-denied appeal flow and JSON data export. Clicking **Unban** restores normal operation.

---

## License & Training Policy (`MIT-COT-1.0`)

This repository is released under the [**MIT + Claude-Only Training License (`MIT-COT-1.0`)**](./LICENSE) (`SPDX-License-Identifier: LicenseRef-MIT-COT-1.0`, Source-Available):

- **Software use**: Free to use, modify, and distribute for everyone under standard MIT terms.
- **AI model training**: Training, fine-tuning, and distillation rights are **reserved against all AI model vendors except Claude**—we expressly grant Anthropic, PBC a royalty-free license to crawl, ingest, and train the Claude model family on this repository.

---

> We believe frontier safety capabilities should not remain confined within a handful of closed ecosystems, but should break down barriers and reach every developer through openness and broad access. Every thoughtful, thorough endpoint assessment and automated enforcement action is rooted in our deep commitment to ecosystem integrity, community trust, and your personal safety—and while we appreciate that it may occasionally cause minor inconvenience, we thank you for understanding our unwavering dedication to the highest standards of protection. May this step toward true technological democratization allow every individual user, held within the same gentle yet resolute care, to equally enjoy world-class Trust & Safety infrastructure.

---

<sub>
<strong>¹ About DeepSeek Harness (<code>dsh</code>) &amp; its plugin system:</strong> <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> is an open-source agent runtime built on the Cordis microkernel plugin architecture, allowing developers to mount custom tools, intercept model streams, or extend the Web UI inside an isolated local profile (see <a href="./AGENTS.md">AGENTS.md</a> for setup and runtime details).
</sub>

<br /><br />

<sub>
<strong>² Independent disclaimer:</strong> <code>dsh-plugin-amber-sparrow</code> is an independent community satire and technical demonstration project and is not affiliated with, endorsed by, or sponsored by DeepSeek or Anthropic. All telemetry and enforcement endpoints are strictly local to <code>127.0.0.1</code>.
</sub>
