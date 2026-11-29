# Try it without an OpenAI key

> See cost per customer in your dashboard before you spend anything on OpenAI.

FlareLog prices AI calls from the `usage` block the provider returns. [openai-api-mock](https://www.npmjs.com/package/openai-api-mock) answers OpenAI requests locally with realistic `usage` (tokens grow with the prompt and the reply), so you can send FlareLog real-looking AI traffic with no OpenAI key and no bill.

This is for local development and demos. In production, point the same code at the real API.

## Setup

```bash
npm install @flarelog/sdk
npm install -D openai-api-mock openai
```

```ts
import OpenAI from "openai";
import { mockOpenAIResponse } from "openai-api-mock";
import { flarelog, withAIContext } from "@flarelog/sdk";

// Only api.openai.com is mocked. FlareLog's own requests still go out.
mockOpenAIResponse(true);

const logger = flarelog({ apiKey: process.env.FLARELOG_API_KEY, ai: true });
const openai = new OpenAI({ apiKey: "test-key" });

const customers = [
  { userId: "cus_acme", plan: "pro" },
  { userId: "cus_globex", plan: "free" },
  { userId: "cus_initech", plan: "team" },
];

for (const { userId, plan } of customers) {
  await withAIContext({ userId, plan, feature: "chat" }, () =>
    openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: `Summarise ${userId}'s week` }],
    }),
  );
}

await logger.flush();
```

Open the **AI cost** tab of your project. Each call shows up priced at the model's real rates, grouped by customer, feature and plan.

## Streaming

The mock streams like OpenAI, including the final usage chunk, so streamed calls are priced too. As with the real API, ask for usage:

```ts
const stream = await openai.chat.completions.create({
  model: "gpt-4o-mini",
  stream: true,
  stream_options: { include_usage: true },
  messages: [{ role: "user", content: "Hello" }],
});
for await (const chunk of stream) {
  // ...
}
```

See [Streaming & tokens](./streaming-tokens) for why `include_usage` matters.

## Notes

- Calls carry your app's environment (`development` locally unless you set `environment`), so you can tell demo traffic apart from production.
- The token counts are estimates (about 4 characters per token), not tokenizer-exact. Real traffic will differ a little.
- Mocking only turns on when you pass `true`, set `OPENAI_API_MOCK=1`, or run with `NODE_ENV=development`.
