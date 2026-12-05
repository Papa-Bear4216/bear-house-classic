import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import http from 'node:http';

// The bridge module is import-safe: its CLI entry (status / token check /
// listen) only runs when invoked directly, so importing it in a test does
// not exit the process or start a server. HOME is pointed at an empty temp
// dir before import so signedIn() is deterministically false — no provider
// CLI is ever spawned by these tests (complete() is only reached after the
// signedIn() check, and the 503 path is asserted instead).
let bridge: typeof import('../scripts/subscription-bridge.mjs');
let emptyHome: string;

beforeAll(async () => {
  emptyHome = await mkdtemp(join(tmpdir(), 'bh-bridge-home-'));
  process.env.HOME = emptyHome;
  process.env.USERPROFILE = emptyHome;
  vi.resetModules();
  bridge = await import('../scripts/subscription-bridge.mjs');
});

afterAll(async () => {
  await rm(emptyHome, { recursive: true, force: true }).catch(() => {});
});

function post(port: number, path: string, body: string, token?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path, method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } },
      (res) => {
        let t = '';
        res.on('data', (c) => { t += c; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

function get(port: number, path: string, token?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path, method: 'GET', headers: token ? { Authorization: `Bearer ${token}` } : {} },
      (res) => {
        let t = '';
        res.on('data', (c) => { t += c; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('lastJsonLine', () => {
  it('returns the last JSON line matching the predicate', () => {
    const text = [
      'starting up',
      '{"event":"log","msg":"hi"}',
      '{"event":"result","result":{"response":"first"}}',
      'not json {',
      '{"event":"result","result":{"response":"second"}}',
    ].join('\n');
    const found = bridge.lastJsonLine(text, (j: any) => j.event === 'result');
    expect(found.result.response).toBe('second');
  });

  it('returns undefined when nothing matches', () => {
    expect(bridge.lastJsonLine('{"event":"log"}\nplain text', (j: any) => j.event === 'result')).toBeUndefined();
    expect(bridge.lastJsonLine('', () => true)).toBeUndefined();
  });

  it('skips lines that are not JSON objects', () => {
    const found = bridge.lastJsonLine('[1,2]\n{"a":1}', (j: any) => j.a === 1);
    expect(found).toEqual({ a: 1 });
  });
});

describe('childEnv', () => {
  it('strips metered API keys and the bridge token, keeps everything else', () => {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    process.env.GEMINI_API_KEY = 'gem-test';
    process.env.SUBSCRIPTION_BRIDGE_TOKEN = 'test-token';
    process.env.MY_KEEP_ME = 'yes';
    const env = bridge.childEnv();
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.SUBSCRIPTION_BRIDGE_TOKEN).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.MY_KEEP_ME).toBe('yes');
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.SUBSCRIPTION_BRIDGE_TOKEN;
    delete process.env.MY_KEEP_ME;
  });
});

describe('isAuthed', () => {
  const token = 'a'.repeat(24);
  it('accepts the exact Bearer token', () => {
    expect(bridge.isAuthed(`Bearer ${token}`, token)).toBe(true);
  });
  it('accepts the token without a Bearer prefix', () => {
    expect(bridge.isAuthed(token, token)).toBe(true);
  });
  it('rejects a wrong token, an empty token, and a missing header', () => {
    expect(bridge.isAuthed('Bearer wrong', token)).toBe(false);
    expect(bridge.isAuthed(`Bearer ${token}`, '')).toBe(false);
    expect(bridge.isAuthed(undefined, token)).toBe(false);
    expect(bridge.isAuthed('', token)).toBe(false);
  });
});

describe('signedIn / printStatus', () => {
  it('reports no provider signed in when no credential files exist', () => {
    expect(bridge.signedIn('claude')).toBe(false);
    expect(bridge.signedIn('codex')).toBe(false);
    expect(bridge.signedIn('antigravity')).toBe(false);
  });

  it('prints one line per provider', () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { lines.push(String(a[0])); });
    try {
      bridge.printStatus();
    } finally {
      spy.mockRestore();
    }
    expect(lines).toHaveLength(3);
    expect(lines.join('\n')).toContain('claude');
    expect(lines.join('\n')).toContain('NOT signed in');
  });

  it('reports signed in when the credential file exists', async () => {
    const home = await mkdtemp(join(tmpdir(), 'bh-bridge-home2-'));
    await mkdir(join(home, '.claude'), { recursive: true });
    await writeFile(join(home, '.claude', '.credentials.json'), '{}');
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    vi.resetModules();
    const fresh = await import('../scripts/subscription-bridge.mjs');
    expect(fresh.signedIn('claude')).toBe(true);
    expect(fresh.signedIn('codex')).toBe(false);
    await rm(home, { recursive: true, force: true }).catch(() => {});
    process.env.HOME = emptyHome;
    process.env.USERPROFILE = emptyHome;
    vi.resetModules();
    bridge = await import('../scripts/subscription-bridge.mjs');
  });
});

describe('run', () => {
  it('resolves with stdout for a command that succeeds', async () => {
    await expect(bridge.run(process.execPath, ['-e', 'process.stdout.write("hi")'], '', tmpdir())).resolves.toBe('hi');
  });

  it('rejects with "not installed" for a missing command', async () => {
    await expect(bridge.run('definitely-not-a-real-command-xyz', [], '', tmpdir())).rejects.toThrow(/not installed/);
  });

  it('rejects when the command exits non-zero with no output', async () => {
    await expect(bridge.run(process.execPath, ['-e', 'process.exit(3)'], '', tmpdir())).rejects.toThrow(/exited 3/);
  });

  it('resolves when the command exits non-zero but produced output', async () => {
    await expect(
      bridge.run(process.execPath, ['-e', 'process.stdout.write("partial"); process.exit(2)'], '', tmpdir()),
    ).resolves.toBe('partial');
  });
});

describe('startBridge HTTP handler', () => {
  const token = 't'.repeat(24);
  let server: ReturnType<typeof bridge.startBridge>;
  let port: number;

  beforeAll(async () => {
    server = bridge.startBridge(token, 0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    port = (server.address() as { port: number }).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects unauthenticated /status with 401', async () => {
    const res = await get(port, '/status');
    expect(res.status).toBe(401);
    expect(JSON.parse(res.text).error).toBe('Unauthorized');
  });

  it('returns signed-in state for an authenticated /status', async () => {
    const res = await get(port, '/status', token);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text)).toEqual({ claude: false, codex: false, antigravity: false });
  });

  it('returns 404 for unknown routes', async () => {
    const res = await get(port, '/nope', token);
    expect(res.status).toBe(404);
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await post(port, '/complete', '{not json', token);
    expect(res.status).toBe(400);
  });

  it('rejects an unknown provider with 400', async () => {
    const res = await post(port, '/complete', JSON.stringify({ provider: 'nope', prompt: 'hi' }), token);
    expect(res.status).toBe(400);
    expect(JSON.parse(res.text).error).toMatch(/provider must be/);
  });

  it('rejects a missing/blank prompt with 400', async () => {
    const res = await post(port, '/complete', JSON.stringify({ provider: 'claude', prompt: '   ' }), token);
    expect(res.status).toBe(400);
    const res2 = await post(port, '/complete', JSON.stringify({ provider: 'claude' }), token);
    expect(res2.status).toBe(400);
  });

  it('returns 503 when the provider is not signed in (never spawns a CLI)', async () => {
    const res = await post(port, '/complete', JSON.stringify({ provider: 'claude', prompt: 'hello' }), token);
    expect(res.status).toBe(503);
    expect(JSON.parse(res.text).error).toMatch(/Not signed in/);
  });

  it('rejects an oversized body with 413', async () => {
    const big = 'x'.repeat(300 * 1024);
    const res = await post(port, '/complete', JSON.stringify({ provider: 'claude', prompt: big }), token);
    expect(res.status).toBe(413);
  });
});

describe('cliEntry (in-process — covers the main-guard block for LCOV)', () => {
  it('status prints providers and exits 0 without killing the process', () => {
    const codes: number[] = [];
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { logs.push(String(a[0])); });
    try {
      bridge.cliEntry(['node', 'subscription-bridge.mjs', 'status'], {}, (c: number) => { codes.push(c); });
    } finally {
      spy.mockRestore();
    }
    expect(codes).toEqual([0]);
    expect(logs.join('\n')).toContain('claude');
  });

  it('exits 1 without a 24+ char token', () => {
    const codes: number[] = [];
    const errs: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errs.push(String(a[0])); });
    try {
      bridge.cliEntry(['node', 'subscription-bridge.mjs'], { SUBSCRIPTION_BRIDGE_TOKEN: '' }, (c: number) => { codes.push(c); });
    } finally {
      spy.mockRestore();
    }
    expect(codes).toEqual([1]);
    expect(errs.join('\n')).toMatch(/24\+ characters/);
  });

  it('starts the bridge on the configured port and logs it', async () => {
    const token = 's'.repeat(24);
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { logs.push(String(a[0])); });
    let server: ReturnType<typeof bridge.startBridge> | undefined;
    try {
      server = bridge.cliEntry(
        ['node', 'subscription-bridge.mjs'],
        { SUBSCRIPTION_BRIDGE_TOKEN: token, SUBSCRIPTION_BRIDGE_PORT: '18791' },
      ) as ReturnType<typeof bridge.startBridge>;
      await new Promise<void>((resolve) => server!.once('listening', resolve));
      expect(logs.join('\n')).toContain('127.0.0.1:18791');
      const res = await get(18791, '/status', token);
      expect(res.status).toBe(200);
    } finally {
      spy.mockRestore();
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  });
});

describe('CLI entry (subprocess — behaviour, not coverage)', () => {
  const runCli = (args: string[], env: Record<string, string> = {}) =>
    new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
      execFile(process.execPath, ['scripts/subscription-bridge.mjs', ...args], { cwd: process.cwd(), env: { ...process.env, ...env } }, (err, stdout, stderr) => {
        resolve({ code: err ? (err as any).code : 0, out: stdout, err: stderr });
      });
    });

  it('status prints all providers and exits 0', async () => {
    const r = await runCli(['status']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('claude');
    expect(r.out).toContain('codex');
    expect(r.out).toContain('antigravity');
  }, 15000);

  it('exits 1 without a 24+ char token', async () => {
    const r = await runCli([], { SUBSCRIPTION_BRIDGE_TOKEN: '' });
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/24\+ characters/);
  }, 15000);
});
