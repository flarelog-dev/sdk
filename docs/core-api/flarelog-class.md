# FlareLog class


FlareLog — OTel-native logging client for Cloudflare Workers, Node.js, and browsers.

v2 is a full rewrite on top of OpenTelemetry. Logs and traces are emitted
via the standard OTel API and exported via OTLP/HTTP JSON to any backend.

Backwards compatibility: the v1 surface (`flarelog()`, `logger.info()`,
`workerFetch()`, `logger.child()`, etc.) is preserved. New features:
- `apiKey` is now optional (defaults to console output)
- Multiple transports fan out to console + OTLP + Flarelog simultaneously
- `workerFetch()` emits OTel SERVER spans with W3C traceparent propagation

## Examples

**Local dev — no API key, no OTLP endpoint**

```ts
const logger = flarelog({});
logger.info("Hello");  // pretty-prints to console
```

**Grafana Cloud free tier — no Flarelog API key needed**

```ts
// wrangler.toml: OTEL_EXPORTER_OTLP_ENDPOINT = "https://otlp-gateway-prod-eu-west-0.grafana.net"
//                OTEL_EXPORTER_OTLP_HEADERS = "Authorization=Basic <base64>"
const logger = flarelog({});
logger.info("Hello");  // ships to Grafana Cloud
```

**Flarelog hosted backend**

```ts
// wrangler.toml: FLARELOG_API_KEY = "fl_your_key"
const logger = flarelog({});
logger.info("Hello");  // ships to Flarelog dashboard
```

**Fan-out — console in dev, Flarelog + Grafana in prod**

```ts
const logger = flarelog({
  apiKey: env.FLARELOG_API_KEY,        // → Flarelog
  otlpEndpoint: env.OTLP_ENDPOINT,      // → Grafana
  transports: [{ type: "console" }],    // → console
});
```

## Constructors

### Constructor

> **new FlareLog**(`config?`): `FlareLog`


#### Parameters

##### config?

[`FlareLogConfig`](configuration.md) = `{}`

#### Returns

`FlareLog`

## Properties

### tracerProvider

> `readonly` **tracerProvider**: `object`


**`Internal`**

Exposed for advanced users who want to integrate with other OTel libraries

#### getTracer()

> **getTracer**(`name`, `version?`): `Tracer`

##### Parameters

###### name

`string`

###### version?

`string`

##### Returns

`Tracer`

***

### loggerProvider

> `readonly` **loggerProvider**: `LoggerProvider`


**`Internal`**

Exposed for advanced users who want to integrate with other OTel libraries

## Methods

### trace()

> **trace**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`\<`string`, `unknown`\>

#### Returns

`void`

***

### debug()

> **debug**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`\<`string`, `unknown`\>

#### Returns

`void`

***

### info()

> **info**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`\<`string`, `unknown`\>

#### Returns

`void`

***

### warn()

> **warn**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`\<`string`, `unknown`\>

#### Returns

`void`

***

### error()

> **error**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`\<`string`, `unknown`\>

#### Returns

`void`

***

### fatal()

> **fatal**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`\<`string`, `unknown`\>

#### Returns

`void`

***

### log()

> **log**(`level`, `message`, `metadata?`, `opts?`): `void`


#### Parameters

##### level

[`LogLevel`](../api/type-aliases/LogLevel.md)

##### message

`string`

##### metadata?

`Record`\<`string`, `unknown`\>

##### opts?

###### source?

`string`

###### traceId?

`string`

###### spanId?

`string`

#### Returns

`void`

***

### logRaw()

> **logRaw**(`entry`): `void`


#### Parameters

##### entry

[`LogEntry`](../api/interfaces/LogEntry.md)

#### Returns

`void`

***

### logError()

> **logError**(`err`, `opts?`): `void`


#### Parameters

##### err

`unknown`

##### opts?

###### message?

`string`

###### level?

[`LogLevel`](../api/type-aliases/LogLevel.md)

###### source?

`string`

###### metadata?

`Record`\<`string`, `unknown`\>

###### traceId?

`string`

#### Returns

`void`

***

### capture()

> **capture**\<`T`\>(`fn`, `opts?`): `Promise`\<`T` \| `undefined`\>


#### Type Parameters

##### T

`T`

#### Parameters

##### fn

() => `T` \| `Promise`\<`T`\>

##### opts?

[`CaptureOptions`](../api/interfaces/CaptureOptions.md)

#### Returns

`Promise`\<`T` \| `undefined`\>

***

### captureSync()

> **captureSync**\<`T`\>(`fn`, `opts?`): `T` \| `undefined`


#### Type Parameters

##### T

`T`

#### Parameters

##### fn

() => `T`

##### opts?

[`CaptureOptions`](../api/interfaces/CaptureOptions.md)

#### Returns

`T` \| `undefined`

***

### withRequest()

> **withRequest**\<`T`\>(`ctx`, `executionCtx`, `handler`): `Promise`\<`T`\>


Wrap a request handler with an OTel SERVER span.

- Extracts W3C traceparent from incoming headers (or starts a new trace)
- Creates a SPAN_KIND_SERVER span with http.method, url.path, etc.
- Attaches the span as active Context so all logs during the handler
  automatically carry traceId + spanId
- Records exceptions and sets span status
- Flushes telemetry via ctx.waitUntil()

#### Type Parameters

##### T

`T`

#### Parameters

##### ctx

[`RequestContext`](../api/interfaces/RequestContext.md)

##### executionCtx

###### waitUntil?

(`promise`) => `void`

##### handler

() => `Promise`\<`T`\>

#### Returns

`Promise`\<`T`\>

***

### startSpan()

> **startSpan**\<`T`\>(`name`, `fn`, `opts?`): `Promise`\<`T`\>


Manually start a span. Returns the span and a wrapped function that ends
the span and flushes telemetry.

#### Type Parameters

##### T

`T`

#### Parameters

##### name

`string`

##### fn

(`span`) => `Promise`\<`T`\>

##### opts?

###### attributes?

`Attributes`

###### kind?

`SpanKind`

#### Returns

`Promise`\<`T`\>

#### Example

```ts
return logger.startSpan("process-payment", async (span) => {
  span.setAttribute("payment.order_id", orderId);
  const result = await charge(orderId);
  span.setAttribute("payment.amount", result.amount);
  return result;
});
```

***

### injectTraceContext()

> **injectTraceContext**(`headers`): `Headers`


Inject the current trace context into outgoing request headers.
Use this when calling other services via fetch() or service bindings
so the trace continues across the call boundary.

#### Parameters

##### headers

`Headers`

#### Returns

`Headers`

***

### getActiveTraceId()

> **getActiveTraceId**(): `string` \| `undefined`


Get the active trace ID (or undefined if no span is active).

#### Returns

`string` \| `undefined`

***

### getActiveSpanId()

> **getActiveSpanId**(): `string` \| `undefined`


Get the active span ID (or undefined if no span is active).

#### Returns

`string` \| `undefined`

***

### addBreadcrumb()

> **addBreadcrumb**(`breadcrumb`): `void`


#### Parameters

##### breadcrumb

`Omit`\<[`Breadcrumb`](../api/interfaces/Breadcrumb.md), `"timestamp"`\>

#### Returns

`void`

***

### setUser()

> **setUser**(`user`): `void`


#### Parameters

##### user

[`UserContext`](../api/interfaces/UserContext.md) \| `null`

#### Returns

`void`

***

### setTag()

> **setTag**(`key`, `value`): `void`


#### Parameters

##### key

`string`

##### value

`string`

#### Returns

`void`

***

### child()

> **child**(`defaults`): [`FlareLogChild`](flarelog-child.md)


#### Parameters

##### defaults

`Record`\<`string`, `unknown`\> \& `object`

#### Returns

[`FlareLogChild`](flarelog-child.md)

***

### workerFetch()

> **workerFetch**\<`T`\>(`handler`): [`WorkerFetchHandler`](../api/type-aliases/WorkerFetchHandler.md)\<`T`\>


#### Type Parameters

##### T

`T` = `Response`

#### Parameters

##### handler

[`WorkerFetchHandler`](../api/type-aliases/WorkerFetchHandler.md)\<`T`\>

#### Returns

[`WorkerFetchHandler`](../api/type-aliases/WorkerFetchHandler.md)\<`T`\>

***

### wrapWorker()

> **wrapWorker**(`WorkerCtor`): (`scriptURL`, `options?`) => `Worker`


#### Parameters

##### WorkerCtor

(`scriptURL`, `options?`) => `Worker`

#### Returns

(`scriptURL`, `options?`) => `Worker`

***

### installConsoleHooks()

> **installConsoleHooks**(`opts?`): () => `void`


#### Parameters

##### opts?

[`ConsoleCaptureOptions`](../api/interfaces/ConsoleCaptureOptions.md)

#### Returns

() => `void`

***

### installGlobalHandlers()

> **installGlobalHandlers**(`opts?`): () => `void`


#### Parameters

##### opts?

###### errors?

`boolean`

###### rejections?

`boolean`

#### Returns

() => `void`

***

### flush()

> **flush**(): `Promise`\<`void`\>


#### Returns

`Promise`\<`void`\>

***

### destroy()

> **destroy**(): `Promise`\<`void`\>


#### Returns

`Promise`\<`void`\>

***

### _getTransports()

> **_getTransports**(): [`Transport`](../api/interfaces/Transport.md)[]


**`Internal`**

Exposed for tests and the factory function

#### Returns

[`Transport`](../api/interfaces/Transport.md)[]
