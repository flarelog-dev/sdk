# Configuration


Configuration options for the FlareLog client (v2 — OTel-native).

The biggest change from v1: `apiKey` is now OPTIONAL. With no API key and no
OTLP endpoint configured, the SDK defaults to console output. This makes the
SDK useful out-of-the-box with zero backend setup.

## Properties

### apiKey?

> `optional` **apiKey?**: `string`


Flarelog API key (optional).

When provided, enables the Flarelog hosted backend transport.
When omitted, the SDK still works — it just exports to console and/or
any OTLP endpoint you configure via `transports` or env vars.

***

### endpoint?

> `optional` **endpoint?**: `string`


Flarelog endpoint. Defaults to https://flarelog.dev

***

### allowInsecure?

> `optional` **allowInsecure?**: `boolean`


Allow insecure HTTP endpoints (not recommended). Defaults to false

***

### level?

> `optional` **level?**: [`LogLevel`](../api/type-aliases/LogLevel.md)


Minimum log level to send. Defaults to "DEBUG"

***

### batchSize?

> `optional` **batchSize?**: `number`


Number of logs to batch before sending. Defaults to 50 (Node), 1 (Worker)

***

### flushIntervalMs?

> `optional` **flushIntervalMs?**: `number`


Flush interval in milliseconds. Defaults to 5000 (Node), 0 (Worker)

***

### debug?

> `optional` **debug?**: `boolean`


Whether to enable debug logging (OTel diag logger + extra console output). Defaults to false

***

### defaultSource?

> `optional` **defaultSource?**: `string`


Default source tag for all logs

***

### includeTimestamps?

> `optional` **includeTimestamps?**: `boolean`


Whether to include timestamps automatically. Defaults to true

***

### autoCapture?

> `optional` **autoCapture?**: [`AutoCaptureConfig`](../api/interfaces/AutoCaptureConfig.md)


Automatic error capture configuration

***

### environment?

> `optional` **environment?**: `string`


Environment name (e.g., "production", "staging", "development") — sets deployment.environment.name resource attr

***

### release?

> `optional` **release?**: `string`


Release version — sets service.version resource attr

***

### serverName?

> `optional` **serverName?**: `string`


Server hostname — sets host.name resource attr

***

### serviceName?

> `optional` **serviceName?**: `string`


Service name — sets service.name resource attr. Defaults to npm_package_name or "unknown_service"

***

### serviceNamespace?

> `optional` **serviceNamespace?**: `string`


Service namespace — sets service.namespace resource attr

***

### resourceAttributes?

> `optional` **resourceAttributes?**: `Record`<`string`, `string`>


Extra resource attributes (in addition to OTEL_RESOURCE_ATTRIBUTES env var)

***

### beforeSend?

> `optional` **beforeSend?**: (`log`) => `false` | [`LogEntry`](../api/interfaces/LogEntry.md)


Callback to modify or drop logs before sending. Return false to drop.

#### Parameters

##### log

[`LogEntry`](../api/interfaces/LogEntry.md)

#### Returns

`false` | [`LogEntry`](../api/interfaces/LogEntry.md)

***

### scrubFields?

> `optional` **scrubFields?**: `string`[]


Fields to scrub from metadata (PII redaction). Defaults to common sensitive fields. Keys are matched by substring. SDK-instrumented attributes under the `gen_ai.*` and `flarelog.*` namespaces are exempt (token counts, latency, cost), so AI telemetry is never redacted.

***

### sampleRate?

> `optional` **sampleRate?**: `number`


Sample rate for logs (0.0 to 1.0). Defaults to 1.0 (100%)

***

### maxBatchSize?

> `optional` **maxBatchSize?**: `number`


Max in-flight buffer size. Defaults to 100

***

### onDrop?

> `optional` **onDrop?**: (`droppedCount`) => `void`


Callback invoked when logs are dropped due to buffer overflow.

#### Parameters

##### droppedCount

`number`

#### Returns

`void`

***

### workerMode?

> `optional` **workerMode?**: `boolean`


Worker mode: auto-detects if not set. When true, uses SimpleProcessor (flush on every event).

***

### transports?

> `optional` **transports?**: [`TransportConfig`](../api/type-aliases/TransportConfig.md)[]


Explicit list of transports. Overrides env-var-based auto-detection.
Use this when you want full control (e.g. fan-out to console + OTLP + Flarelog).

***

### otlpEndpoint?

> `optional` **otlpEndpoint?**: `string`


OTLP/HTTP endpoint for any OTel backend (Grafana Cloud, Honeycomb, Tempo, etc.).
Shorthand for `transports: [{ type: "otlp", endpoint }]`.
Can also be set via OTEL_EXPORTER_OTLP_ENDPOINT env var.

***

### otlpHeaders?

> `optional` **otlpHeaders?**: `Record`<`string`, `string`>


Headers for the OTLP transport (e.g. Authorization). Shorthand for transports[0].headers.

***

### warnOnConsoleFallback?

> `optional` **warnOnConsoleFallback?**: `boolean`


Warn to `console.warn` when the SDK falls back to `ConsoleTransport` because no backend is configured (i.e., `FLARELOG_API_KEY` and `OTEL_EXPORTER_OTLP_ENDPOINT` are both unset AND no explicit `transports` array was provided).

- `true` (default): emit a one-time `console.warn` describing the fallback and how to fix it.
- `false`: suppress the warning (for users who intentionally want console-only logging).

The warning is emitted at most once per `FlareLog` instance.

***

### ignorePaths?

> `optional` **ignorePaths?**: `Array`<`string` | `RegExp` | (`pathname`: `string`) => `boolean`>


Request path patterns to skip when wrapping handlers with `workerFetch()`, `pagesFunction()`, or `logger.withRequest()`.

When the incoming request's URL pathname matches any entry, the SDK bypasses span creation, log emission, and end-of-request flush entirely — the handler runs as if the SDK weren't installed. This is the recommended way to keep browser-driven noise (e.g. `/favicon.ico`, `/robots.txt`, static-asset prefixes) out of your dashboard without touching your handler code.

Each entry can be:
- a string: matched if the pathname equals it (case-sensitive)
- a RegExp: matched if `pattern.test(pathname)` returns true
- a function: matched if `(pathname) => boolean` returns true

Matching happens against `new URL(request.url).pathname` only — query string and host are ignored.

***

### scrubFields?

> `optional` **scrubFields?**: `string[]`


Fields to scrub from metadata (PII redaction). When a key in `metadata` matches any entry in this array (substring match), its value is replaced with `"[REDACTED]"` before the log is exported. SDK-instrumented attributes under the `gen_ai.*` and `flarelog.*` namespaces are exempt so AI token/latency/cost telemetry is preserved.

Defaults to common sensitive fields (e.g. `password`, `secret`, `token`, `authorization`).

***

### onDrop?

> `optional` **onDrop?**: (`droppedCount`: `number`) => `void`


Callback invoked when logs are dropped due to buffer overflow (i.e. the in-flight queue exceeds `maxBatchSize`). Use this to track telemetry loss in your own metrics or alerting system.

```typescript
const logger = flarelog({
  maxBatchSize: 100,
  onDrop: (count) => {
    console.warn(`FlareLog dropped ${count} log(s) due to buffer overflow`);
  },
});
```

***
