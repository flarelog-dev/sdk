# OpenTelemetry

FlareLog SDK v2 is built on top of OpenTelemetry. While the SDK works out-of-the-box with zero OTel knowledge, understanding the OTel integration helps you leverage advanced features.

## What is OpenTelemetry?

OpenTelemetry (OTel) is an industry-standard, vendor-neutral observability framework for cloud-native software. It provides APIs, SDKs, and tooling to collect and export telemetry data:

- **Logs**: Structured event records capturing severity, body message, and metadata (resource attributes + log attributes).
- **Traces**: Request flows represented as spans across a distributed system.
- **Metrics**: Numerical measurements of performance over time (not currently emitted by this SDK).

FlareLog uses OTel under the hood to standardize logs and traces, ensuring your telemetry is forward-compatible with any OTel collector (like Grafana Cloud, Honeycomb, Datadog, or an OpenTelemetry Collector).

## Send from an existing OpenTelemetry setup {#otlp-endpoint}

Already instrumented with OpenTelemetry, in any language? Point your OTLP exporter at FlareLog. No FlareLog SDK needed.

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=https://flarelog.dev/api
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer fl_your_api_key"
```

| Signal | Endpoint |
|---|---|
| Logs | `https://flarelog.dev/api/v1/logs` |
| Traces | `https://flarelog.dev/api/v1/traces` |

- FlareLog accepts OTLP over HTTP, with protobuf (`http/protobuf`, the default in most SDKs) or JSON (`http/json`) encoding, compressed with gzip or not. gRPC isn't supported.
- Authenticate with a project API key in the `Authorization: Bearer` header. Create one in your project's **Settings → API keys**.
- Spans that follow the OpenTelemetry GenAI conventions (`gen_ai.*`) are priced on arrival, so AI cost shows up in the dashboard like it does with the SDK.

### Cost per customer from OpenTelemetry {#otel-attribution}

Set these attributes on each AI span to see cost and margin per customer, feature and plan:

| Attribute | Meaning |
|---|---|
| `user.id` | The customer or account ID. Send an ID, not an email or name. |
| `flarelog.feature` | The feature that made the call, such as `chat` |
| `flarelog.plan` | The customer's plan, such as `free` or `pro` |

### Python example

Export spans with the official protobuf exporter, and tag them with the customer from a span processor:

```bash
pip install opentelemetry-sdk opentelemetry-exporter-otlp-proto-http
```

```python
from contextvars import ContextVar

from opentelemetry import trace
from opentelemetry.sdk.trace import SpanProcessor, TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

# Who the current request is for. Set it once per request.
customer = ContextVar("flarelog_customer", default={})

class CustomerAttributes(SpanProcessor):
    def on_start(self, span, parent_context=None):
        for key, value in customer.get().items():
            span.set_attribute(key, value)

provider = TracerProvider()
provider.add_span_processor(CustomerAttributes())
provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))  # reads OTEL_EXPORTER_OTLP_*
trace.set_tracer_provider(provider)

# In each request handler, before the AI call:
customer.set({"user.id": user.id, "flarelog.plan": user.plan, "flarelog.feature": "chat"})
```

Record the AI calls themselves with any OpenTelemetry GenAI instrumentation for your client, such as OpenTelemetry's OpenAI instrumentation, OpenLLMetry or OpenInference. Their spans carry the `gen_ai.*` attributes FlareLog prices.

---

## SDK Architecture Under the Hood

The SDK wraps standard OpenTelemetry providers and processors:

```
                  ┌────────────────────────────────────────────────────────┐
                  │                    Your Application                    │
                  └───────────┬────────────────────────────────┬───────────┘
                              │ logs                           │ traces
                              ▼                                ▼
                  ┌───────────────────────┐        ┌───────────────────────┐
                  │    FlareLog Client    │        │       OTel API        │
                  └───────────┬───────────┘        └───────────┬───────────┘
                              │                                │
                              ▼                                ▼
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                                    OpenTelemetry SDK                                   │
├───────────────────────────────────────┬────────────────────────────────────────────────┤
│ LoggerProvider                        │ TracerProvider                                 │
│ ├─ LogRecordProcessor                 │ ├─ SpanProcessor                               │
│ │   ├─ SimpleProcessor (Worker Mode)  │ │   ├─ SimpleProcessor (Worker Mode)           │
│ │   └─ BatchProcessor (Node.js Mode)  │ │   └─ BatchProcessor (Node.js Mode)           │
└─┴───┴───┬─────────────────────────────┴─┴───┴───┬──────────────────────────────────────┘
          │                                       │
          ▼                                       ▼
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ Exporters / Transports                                                                 │
│ ├─ ConsoleTransport (Default console formatting)                                       │
│ ├─ FlarelogTransport (Ships via custom protocols to Flarelog dashboard)                 │
│ └─ OTLPTransport (Sends standard OTLP/HTTP JSON)                                       │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

### Log and Span Processors

The SDK dynamically selects the OTel processor based on your runtime environment:
- **BatchProcessor**: Default for long-running Node.js processes. Buffers logs and traces, sending them in batches every 5 seconds (configurable via `flushIntervalMs` and `batchSize`) to minimize CPU/network overhead.
- **SimpleProcessor**: Activated in Serverless/Edge environments (Cloudflare Workers, Vercel Edge). Flushes each event immediately to ensure no data is lost before the execution context halts.

---

## Exposing OTel Providers

Because FlareLog initializes standard OTel providers, it exposes them on the `logger` instance. This allows you to integrate standard OTel libraries or third-party instrumentation:

```typescript
import { flarelog } from "@flarelog/sdk";
import { trace } from "@opentelemetry/api";

const logger = flarelog({ apiKey: "fl_your_key" });

// Access the underlying OTel providers
const tracerProvider = logger.tracerProvider;
const loggerProvider = logger.loggerProvider;

// Register them globally so auto-instrumentation libraries can use them
tracerProvider.register();

// Or use the tracer provider to get a custom OTel tracer
const tracer = trace.getTracer("my-custom-library");

await tracer.startActiveSpan("custom-business-step", async (span) => {
  // Your logic here
  span.setAttribute("custom.key", "value");
  span.end();
});
```

---

## When to Use OTel Features

You don't need to configure OTel explicitly for basic logging. The SDK handles everything automatically. However, you may want to use OTel features when:

- You need **distributed tracing** across multiple services
- You want to **fan out** to multiple backends (FlareLog + Grafana + Honeycomb)
- You're integrating with other **OTel-compatible tools**
- You need **W3C trace context propagation** for microservices

## Architecture

```
Your Code → FlareLog SDK → OTel API → OTLP/HTTP JSON → Backend
                              ↓
                         Console (default)
```

The SDK abstracts OTel complexity while exposing it for advanced use cases.

## Next Steps

- [Trace Propagation](trace-propagation.md) — W3C headers and distributed tracing
- [Fan-out](fan-out.md) — Ship to multiple backends simultaneously
