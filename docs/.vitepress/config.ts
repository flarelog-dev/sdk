import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'FlareLog Docs',
  description: 'Limit AI agent spending, stop repeated tool calls and track LLM costs per customer with the FlareLog SDK for TypeScript and JavaScript.',
  base: '/',
  cleanUrls: true,
  lastUpdated: true,

  head: [
    ['link', { rel: 'icon', href: '/favicon.ico' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
    ['link', { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700;800&display=swap' }],
    ['meta', { name: 'theme-color', content: '#09090b' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:locale', content: 'en' }],
    ['meta', { property: 'og:title', content: 'FlareLog SDK — AI agent spending limits and LLM cost tracking' }],
    ['meta', { property: 'og:description', content: 'Stop tool loops, preview monthly budgets and see what each customer costs in AI. No proxy required.' }],
  ],

  themeConfig: {
    logo: '/logo.svg',
    siteTitle: 'FlareLog Docs',

    nav: [
      { text: 'Quickstart', link: '/getting-started/quickstart', activeMatch: '^/getting-started/' },
      { text: 'AI costs & limits', link: '/ai-observability/', activeMatch: '^/ai-observability/' },
      { text: 'Integrations', link: '/guides/nodejs', activeMatch: '^/(guides|frameworks|platforms)/' },
      { text: 'API', link: '/core-api/', activeMatch: '^/(core-api|api|otel-integration)/' },
      {
        text: 'v2.x',
        items: [
          { text: 'Changelog', link: 'https://github.com/flarelog-dev/sdk/releases' },
          { text: 'npm', link: 'https://www.npmjs.com/package/@flarelog/sdk' },
          { text: 'Migrate from v1', link: '/guides/migration' },
          { text: 'flarelog.dev', link: 'https://flarelog.dev' },
        ]
      },
    ],

    // One sidebar for every page, so the whole map is always visible.
    sidebar: [
      {
        text: 'Get started',
        items: [
          { text: 'Quickstart', link: '/getting-started/quickstart' },
          { text: 'Installation', link: '/getting-started/installation' },
          { text: 'Ways to connect', link: '/getting-started/choosing-integration' },
        ]
      },
      {
        text: 'AI costs & limits',
        items: [
          { text: 'Overview', link: '/ai-observability/' },
          { text: 'Cost per customer', link: '/ai-observability/#cost-and-margin-per-customer' },
          { text: 'Simulate monthly budgets', link: '/ai-observability/budget-simulation' },
          { text: 'Agent limits & tool loops', link: '/ai-observability/run-guard' },
          { text: 'Streaming & tokens', link: '/ai-observability/streaming-tokens' },
          { text: 'Try without an OpenAI key', link: '/ai-observability/try-without-a-key' },
        ]
      },
      {
        text: 'Integrations',
        collapsed: false,
        items: [
          { text: 'Node.js', link: '/guides/nodejs' },
          { text: 'Next.js', link: '/frameworks/nextjs' },
          { text: 'Vercel', link: '/platforms/vercel' },
          { text: 'Cloudflare Workers', link: '/platforms/cloudflare-workers' },
          { text: 'Hono', link: '/frameworks/hono' },
          { text: 'Express', link: '/frameworks/express' },
          { text: 'TanStack Start', link: '/frameworks/tanstack-start' },
          { text: 'Lovable', link: '/platforms/lovable' },
          { text: 'Supabase', link: '/platforms/supabase' },
          { text: 'Browser & React', link: '/guides/browser' },
          { text: 'Bun, Deno, Lambda & more', link: '/guides/runtimes' },
          { text: 'MCP servers', link: '/guides/mcp-servers' },
        ]
      },
      {
        text: 'Logs & errors',
        collapsed: true,
        items: [
          { text: 'Overview', link: '/core-api/' },
          { text: 'Logging methods', link: '/core-api/logging-methods' },
          { text: 'Error handling', link: '/core-api/error-handling' },
          { text: 'Configuration', link: '/core-api/configuration' },
          { text: 'Transports', link: '/core-api/transports' },
          { text: 'Advanced features', link: '/guides/advanced' },
        ]
      },
      {
        text: 'OpenTelemetry',
        collapsed: true,
        items: [
          { text: 'Overview', link: '/otel-integration/overview' },
          { text: 'Send OTLP to FlareLog', link: '/otel-integration/overview#otlp-endpoint' },
          { text: 'Trace propagation', link: '/otel-integration/trace-propagation' },
          { text: 'Send to several backends', link: '/otel-integration/fan-out' },
        ]
      },
      {
        text: 'Reference',
        collapsed: true,
        items: [
          { text: 'FlareLog class', link: '/core-api/flarelog-class' },
          { text: 'Child loggers', link: '/core-api/flarelog-child' },
          { text: 'Full API reference', link: '/api/README' },
          { text: 'Migrate from v1', link: '/guides/migration' },
        ]
      },
    ],

    socialLinks: [
      { icon: 'github', link: 'https://github.com/flarelog-dev/sdk' },
    ],

    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2026 Remote Skills LTD',
    },

    search: {
      provider: 'local',
    },

    editLink: {
      pattern: 'https://github.com/flarelog-dev/sdk/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },

    outline: {
      level: [2, 3],
      label: 'On this page',
    },

    docFooter: { prev: 'Previous', next: 'Next' },
  },

  sitemap: {
    hostname: 'https://docs.flarelog.dev',
  },

  markdown: {
    lineNumbers: false,
    theme: {
      dark: 'vitesse-dark',
      light: 'vitesse-dark', // keep dark theme even in light mode to match your dark-only design
    },
  },

  vite: {
    build: {
      target: 'esnext'
    }
  },

  outDir: '../dist-docs',
})
