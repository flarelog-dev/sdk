import type { Context, Span, SpanContext } from "./types";

const SPAN_KEY = Symbol("flarelog.span");

export const ROOT_CONTEXT: Context = new Map();

let contextManager: ContextManager | undefined;

export interface ContextManager {
  active(): Context;
  with<A extends unknown[], F extends (...args: A) => unknown>(
    context: Context,
    fn: F,
    thisArg?: unknown,
    ...args: A
  ): ReturnType<F>;
}

class StackContextManager implements ContextManager {
  private stack: Context[] = [ROOT_CONTEXT];

  active(): Context {
    return this.stack[this.stack.length - 1] ?? ROOT_CONTEXT;
  }

  with<A extends unknown[], F extends (...args: A) => unknown>(
    context: Context,
    fn: F,
    thisArg?: unknown,
    ...args: A
  ): ReturnType<F> {
    this.stack.push(context);
    try {
      return fn.call(thisArg, ...args) as ReturnType<F>;
    } finally {
      this.stack.pop();
    }
  }
}

class AsyncContextManager implements ContextManager {
  private als: { getStore(): Context | undefined; run<R>(store: Context, callback: (...args: unknown[]) => R, ...args: unknown[]): R };

  constructor(alsCtor: new <T>() => { getStore(): T | undefined; run<R>(store: T, callback: (...args: unknown[]) => R, ...args: unknown[]): R }) {
    this.als = new alsCtor<Context>();
  }

  active(): Context {
    return this.als.getStore() ?? ROOT_CONTEXT;
  }

  with<A extends unknown[], F extends (...args: A) => unknown>(
    context: Context,
    fn: F,
    thisArg?: unknown,
    ...args: A
  ): ReturnType<F> {
    return this.als.run(context, fn as unknown as (...args: unknown[]) => ReturnType<F>, thisArg, ...args) as ReturnType<F>;
  }
}

type ALSConstructor = new <T>() => { getStore(): T | undefined; run<R>(store: T, callback: (...args: unknown[]) => R, ...args: unknown[]): R };

/**
 * Find an AsyncLocalStorage without importing `node:async_hooks`, so the SDK
 * stays dependency-free and bundles for Workers and browsers unchanged:
 *  1. `globalThis.AsyncLocalStorage` (Workers `nodejs_als`, Deno, Bun, polyfills)
 *  2. `process.getBuiltinModule("node:async_hooks")` (Node.js 20.16+ / 22.3+,
 *     Workers with `nodejs_compat`)
 */
function findAsyncLocalStorage(): ALSConstructor | undefined {
  const g = globalThis as {
    AsyncLocalStorage?: ALSConstructor;
    process?: { getBuiltinModule?: (id: string) => { AsyncLocalStorage?: ALSConstructor } | undefined };
  };
  if (g.AsyncLocalStorage) return g.AsyncLocalStorage;
  try {
    return g.process?.getBuiltinModule?.("node:async_hooks")?.AsyncLocalStorage;
  } catch {
    return undefined;
  }
}

export function ensureContextManager(): ContextManager {
  if (contextManager) return contextManager;
  try {
    const als = findAsyncLocalStorage();
    contextManager = als ? new AsyncContextManager(als) : new StackContextManager();
  } catch {
    contextManager = new StackContextManager();
  }
  return contextManager;
}

export function activeContext(): Context {
  return ensureContextManager().active();
}

export function withContext<A extends unknown[], F extends (...args: A) => unknown>(
  context: Context,
  fn: F,
  thisArg?: unknown,
  ...args: A
): ReturnType<F> {
  return ensureContextManager().with(context, fn, thisArg, ...args);
}

export function setSpan(context: Context, span: Span): Context {
  const ctx = new Map(context);
  ctx.set(SPAN_KEY, span);
  return ctx;
}

export function getSpan(context: Context): Span | undefined {
  return context.get(SPAN_KEY) as Span | undefined;
}

export function getSpanContext(context: Context): SpanContext | undefined {
  const span = getSpan(context);
  return span?.spanContext();
}
