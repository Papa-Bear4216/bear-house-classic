// Playwright config — Bear House Classic E2E.
// Real Supabase-backed suite (see docs/e2e/README.md). No mocks: every test
// runs against the local preview build + the real Supabase project + the
// deployed /api backend. Zero model calls in the routine suite except the
// product's own AI-categorize call on chore creation (documented in the README).
// Trace mode: TRACE_MODE=all retains every trace (first validation / release
// evidence); default is retain-on-failure.
import { defineConfig } from '@playwright/test';

const proxyUrl = process.env.E2E_BROWSER_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy || undefined;
// Browser proxy precedence: E2E_BROWSER_PROXY first. On this VM Chromium
// cannot use the egress proxy directly (it will not send Proxy-Authorization
// pre-emptively, so CONNECT tunnels fail); run ~/workspace/tools/local-proxy.mjs
// and set E2E_BROWSER_PROXY=http://127.0.0.1:18080. CI runners have direct
// internet and leave all of these unset.
// The egress proxy needs Basic auth. Embedding credentials in the --proxy-server
// URL makes Chromium's CONNECT fail (ERR_TUNNEL_CONNECTION_FAILED), so split
// them out: Playwright hands username/password to Chromium separately.
let proxyOption: { server: string; username?: string; password?: string; bypass?: string } | undefined;
if (proxyUrl) {
  try {
    const u = new URL(proxyUrl);
    proxyOption = {
      server: `${u.protocol}//${u.host}`,
      ...(u.username ? { username: decodeURIComponent(u.username) } : {}),
      ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
      bypass: 'localhost,127.0.0.1',
    };
  } catch {
    proxyOption = { server: proxyUrl, bypass: 'localhost,127.0.0.1' };
  }
}
const traceMode = process.env.TRACE_MODE === 'all' ? 'on' : 'retain-on-failure';

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://127.0.0.1:4173',
    trace: traceMode,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    ...(proxyOption ? { proxy: proxyOption } : {}),
  },
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:4173/',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  // Local VM has no Playwright-managed Chromium (playwright.dev download is
  // approval-gated); Google Chrome extracted under ~/workspace/tools/chrome
  // is used via E2E_CHROME_PATH. CI installs Playwright Chromium and leaves
  // this unset.
  projects: [{
    name: 'chromium',
    use: {
      browserName: 'chromium',
      ...(process.env.E2E_CHROME_PATH
        ? { launchOptions: { executablePath: process.env.E2E_CHROME_PATH } }
        : {}),
    },
  }],
});
