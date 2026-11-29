# Security Policy

## Reporting a Vulnerability

The FlareLog team takes security bugs seriously. We appreciate your efforts to responsibly disclose your findings, and will make every effort to acknowledge your contributions.

### Where to report

**Do NOT open a public GitHub issue for security vulnerabilities.**

Instead, please report security issues privately using **one** of the following channels, in order of preference:

1. **GitHub Security Advisories** (preferred): Go to <https://github.com/flarelog-dev/sdk/security/advisories/new> and submit a private vulnerability report.
2. **Email:** Send an email to <security@flarelog.dev>. Please do not send sensitive proof-of-concept material over plain email; ask for a secure channel if your report includes exploit details.

Please include the following in your report so we can triage quickly:

- A description of the issue and its potential impact
- A minimal proof of concept (code, reproduction steps, or a failing test)
- The affected versions of `@flarelog/sdk`, the runtime (Node.js version, Cloudflare Workers, browser), and the host framework (Express / Hono / Next.js / TanStack Start / React) where applicable
- Any mitigations you have already identified
- Your preferred disclosure timeline and whether you would like to be credited

### Response timelines

| Step                              | Target SLA      |
| --------------------------------- | --------------- |
| Acknowledge receipt of report     | Within 48 hours |
| Initial assessment / triage       | Within 5 business days |
| Fix or mitigation for high-severity issues | Within 14 days |
| Coordinated public disclosure     | Within 90 days, or sooner by mutual agreement |

If you do not receive a response within 48 hours, please follow up by emailing <security@flarelog.dev> again — it may have been caught by a spam filter.

## Scope

### In scope

The following components of the `flarelog-dev/sdk` repository are in scope:

- `src/` — all source code shipped in the published package
- `src/frameworks/` — framework adapter entry points (`express`, `hono`, `next`, `react`, `tanstack-start`, `cf-workers`, `vercel`, `cf-pages`)
- `src/otel/` — the log ingestion pipeline, batch processors, and HTTP transports
- `src/ai/` — AI inference instrumentation, including the `fetch` interceptor, provider matchers, SSE parsing, and sample capture
- `src/dedup.ts`, `src/errors.ts`, `src/console.ts` — instrumentation hooks
- The `exports` map in `package.json` and the resulting published artifacts in `dist/`
- Default PII scrubbing behavior in `src/client.ts` (`scrubFields`, `beforeSend`)
- Sample capture in `src/ai/` (`captureSamples`, `maxPromptSampleChars`)
- HTTPS enforcement on the ingestion endpoint. Note that this is enforced by `FlarelogTransport`; `OTLPTransport` does **not** enforce HTTPS, so a plaintext `http://` OTLP endpoint configured by the user will send its configured headers unencrypted.

### Out of scope

The following are **not** managed by this repository and should be reported to their respective maintainers:

- The FlareLog hosted platform, web dashboard, and ingestion API at `flarelog.dev` — report via the in-app support channel or <security@flarelog.dev> with `Platform` in the subject.
- Vulnerabilities in upstream dependencies (e.g. `react`, `next`, `hono`, `express`). Report them to the upstream project directly; we will update our dependency ranges as fixes become available.
- Self-hosted FlareLog server deployments not using code from this repository.
- Issues that require privileged access to a reporter's own machine, network, or cloud account.

### What we do not consider a vulnerability

- Log injection from untrusted application data that is forwarded through `logger.log()` — that is the application's responsibility to sanitize before logging. The SDK's `scrubFields` and `beforeSend` hooks exist to support this, but they are opt-in redaction, not a security boundary.
- Sending logs over plain HTTP to a user-configured endpoint with `allowInsecure: true` explicitly set. The SDK refuses plain HTTP by default; opting out of that is the user's responsibility.
- Rate limiting or quota enforcement on the ingestion endpoint — that is platform-side behavior.

## Supported versions

We provide security fixes for the following versions of `@flarelog/sdk`:

| Version | Supported          | Notes                          |
| ------- | ------------------ | ------------------------------ |
| 2.x     | :white_check_mark: | Current stable line            |
| 1.x     | :x:                | End of life; upgrade required  |
| < 1.0   | :x:                | Pre-release; upgrade required  |

Only the latest minor release of the current major line receives active security patches. When a new minor is released, the previous minor enters a 30-day grace period during which critical fixes may be backported at our discretion.

## What the published package does at runtime

For anyone auditing `@flarelog/sdk` (for example after a Socket or npm audit report):

- **Dependencies:** none. `next`, `react` and `@tanstack/react-start` are optional peer dependencies used only by their framework adapters.
- **Install scripts:** none. Nothing runs on `npm install`.
- **No `eval`, no `new Function`**, no filesystem access and no child processes.
- **Network:** `fetch` POSTs to the ingestion endpoint you configure. The default is `https://flarelog.dev`; `OTEL_EXPORTER_OTLP_*` or the `endpoint` option point it elsewhere. No other hosts are contacted.
- **Environment variables read:** `FLARELOG_API_KEY`, `FLARELOG_ENDPOINT`, `FLARELOG_ENVIRONMENT`, `FLARELOG_RELEASE`, `FLARELOG_SERVER_NAME`, the standard `OTEL_*` exporter and resource variables, `NODE_ENV`, `NO_COLOR`, and platform metadata (`VERCEL_*`, `CF_PAGES_COMMIT_SHA`) for release and environment tags.
- **Dynamic import:** on Cloudflare Workers the SDK loads the runtime module `cloudflare:workers` to read `env` bindings. The specifier is built at runtime so bundlers don't try to resolve it; on other runtimes the import fails and is ignored.
- **Global `fetch`:** importing the main entry or `@flarelog/sdk/ai` replaces `globalThis.fetch` with a wrapper that forwards every call unchanged. It only records AI provider calls once AI tracking is enabled (`ai: true` or `instrumentFetch()`), and it never changes requests or responses.
- **Global handlers:** with auto-capture enabled, the SDK listens for uncaught errors and unhandled rejections and wraps `console` methods to forward their output. Each hook returns a cleanup function.

## Security-relevant configuration

When deploying FlareLog, review the following configuration knobs. Misconfiguration of any of these can weaken the security posture of your application:

- **`apiKey`** — Required. Treat as a secret. Never commit to version control; load from your environment (`process.env.FLARELOG_API_KEY`, `wrangler.toml` secrets, Vercel project env vars, etc.).
- **`allowInsecure: true`** — Disables HTTPS enforcement on the ingestion endpoint. Only use for local development against `http://localhost`. Never enable in production.
- **`scrubFields`** — Default list redacts common credential-bearing keys (`password`, `secret`, `token`, `apiKey`, `api_key`, `authorization`, `auth`, `cookie`, `session`, `credit_card`, `creditCard`, `ssn`). Matching is **substring-based**, so `token` also matches `refreshToken`, `tokenCount`, and similar. **Emails, phone numbers, and free-form names are NOT scrubbed by default.** Extend the list or supply a custom `beforeSend` hook for stricter PII redaction.
- **`ai.captureSamples`** — Defaults to `false`. When enabled, up to `maxPromptSampleChars` (default 500) of prompt and completion content is attached to spans as `flarelog.ai.prompt_sample` / `flarelog.ai.completion_sample`. These span attributes are **not** passed through `scrubFields`, so enabling this can ship model output containing PII to your backend.
- **`beforeSend`** — Synchronous hook invoked before each log is queued. Return `false` to drop the log entirely, or mutate the payload to remove sensitive data.

## Acknowledgments

We are grateful to the security researchers and community members who help keep FlareLog safe. Contributors to security fixes will be credited in the relevant GitHub Security Advisory and in the GitHub Release notes for the fixed release, unless they prefer to remain anonymous.
