# Child loggers


`FlareLogChild` is a lightweight wrapper around the parent `FlareLog` logger that automatically merges a set of default metadata/tags into all logs emitted through it.

## When to use Child Loggers

Child loggers are ideal for request-scoped logging, structured operation tracing, or component-level logging:
- **Request Tracing**: Capture the incoming HTTP request context (`traceId`, `method`, `path`, client `ip`) and attach it to every log emitted during that request.
- **Sub-operations**: Scope logs within a complex workflow (e.g. `operation: "process-payment"`) to make filtering in the dashboard easier.
- **Context Inheritance**: Child loggers inherit global user contexts, tags, and transports from the parent logger.

## Usage Example

```typescript
import { flarelog } from "@flarelog/sdk";

const logger = flarelog({ apiKey: "fl_your_key" });

// Create a request-scoped child logger
const reqLogger = logger.child({
  traceId: "uuid-1234-5678",
  source: "http-handler",
  userId: "usr_99",
});

// Emitting logs via the child logger automatically attaches the defaults
reqLogger.info("Fetching database records");
// Output metadata: { traceId: "uuid-1234-5678", userId: "usr_99", source: "http-handler" }

// You can create nested child loggers
const dbLogger = reqLogger.child({
  source: "database", // overrides parent source
  query: "SELECT * FROM users",
});

dbLogger.info("Executing query");
// Output metadata: { traceId: "uuid-1234-5678", userId: "usr_99", source: "database", query: "SELECT..." }
```

## Flushes and Lifecycle

Calling `.flush()` on a child logger directly delegates to the parent logger's flush mechanism. You do not need to manage the batch processor or configuration separately for children; they share the same underlying OpenTelemetry provider and transports.


## Implements

- [`FlareLogLike`](../api/interfaces/FlareLogLike.md)

## Constructors

### Constructor

> **new FlareLogChild**(`parent`, `defaults`): `FlareLogChild`


#### Parameters

##### parent

[`FlareLog`](flarelog-class.md)

##### defaults

`Record`<`string`, `unknown`> & `object`

#### Returns

`FlareLogChild`

## Methods

### trace()

> **trace**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`<`string`, `unknown`>

#### Returns

`void`

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`trace`](../api/interfaces/FlareLogLike.md#trace)

***

### debug()

> **debug**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`<`string`, `unknown`>

#### Returns

`void`

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`debug`](../api/interfaces/FlareLogLike.md#debug)

***

### info()

> **info**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`<`string`, `unknown`>

#### Returns

`void`

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`info`](../api/interfaces/FlareLogLike.md#info)

***

### warn()

> **warn**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`<`string`, `unknown`>

#### Returns

`void`

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`warn`](../api/interfaces/FlareLogLike.md#warn)

***

### error()

> **error**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`<`string`, `unknown`>

#### Returns

`void`

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`error`](../api/interfaces/FlareLogLike.md#error)

***

### fatal()

> **fatal**(`message`, `metadata?`): `void`


#### Parameters

##### message

`string`

##### metadata?

`Record`<`string`, `unknown`>

#### Returns

`void`

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`fatal`](../api/interfaces/FlareLogLike.md#fatal)

***

### log()

> **log**(`level`, `message`, `metadata?`, `opts?`): `void`


#### Parameters

##### level

[`LogLevel`](../api/type-aliases/LogLevel.md)

##### message

`string`

##### metadata?

`Record`<`string`, `unknown`>

##### opts?

###### source?

`string`

###### traceId?

`string`

###### spanId?

`string`

#### Returns

`void`

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`log`](../api/interfaces/FlareLogLike.md#log)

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

`Record`<`string`, `unknown`>

###### traceId?

`string`

#### Returns

`void`

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`logError`](../api/interfaces/FlareLogLike.md#logerror)

***

### addBreadcrumb()

> **addBreadcrumb**(`breadcrumb`): `void`


#### Parameters

##### breadcrumb

`Omit`<[`Breadcrumb`](../api/interfaces/Breadcrumb.md), `"timestamp"`>

#### Returns

`void`

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`addBreadcrumb`](../api/interfaces/FlareLogLike.md#addbreadcrumb)

***

### setUser()

> **setUser**(`user`): `void`


#### Parameters

##### user

[`UserContext`](../api/interfaces/UserContext.md) \| `null`

#### Returns

`void`

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`setUser`](../api/interfaces/FlareLogLike.md#setuser)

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

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`setTag`](../api/interfaces/FlareLogLike.md#settag)

***

### flush()

> **flush**(): `Promise`<`void`>


#### Returns

`Promise`<`void`>

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`flush`](../api/interfaces/FlareLogLike.md#flush)

***

### child()

> **child**(`defaults`): `FlareLogChild`


#### Parameters

##### defaults

`Record`<`string`, `unknown`> & `object`

#### Returns

`FlareLogChild`

#### Implementation of

[`FlareLogLike`](../api/interfaces/FlareLogLike.md).[`child`](../api/interfaces/FlareLogLike.md#child)
