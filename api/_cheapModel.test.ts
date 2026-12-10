import { describe, it, expect, afterEach, vi } from 'vitest';
import { tryCheapModel, tryCheapModelDetailed, cheapModelEnabled } from './_cheapModel.js';

afterEach(() => {
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
  delete process.env.HERMES_CHEAP_MODEL;
  vi.unstubAllGlobals();
});

describe('cheap model tier', () => {
  it('is off without a gateway key and never calls out', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect(cheapModelEnabled()).toBe(false);
    expect(await tryCheapModel('hi')).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('falls back to the deployment OIDC token when no key is set', async () => {
    process.env.VERCEL_OIDC_TOKEN = 'oidc.jwt.token';
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] })));
    vi.stubGlobal('fetch', f);
    expect(cheapModelEnabled()).toBe(true);
    expect(await tryCheapModel('hi')).toBe('ok');
    expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer oidc.jwt.token');
  });

  it('can be switched off explicitly', () => {
    process.env.AI_GATEWAY_API_KEY = 'vck_x';
    process.env.HERMES_CHEAP_MODEL = 'off';
    expect(cheapModelEnabled()).toBe(false);
  });

  it('calls the gateway with the default model and returns the text', async () => {
    process.env.AI_GATEWAY_API_KEY = 'vck_x';
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] })));
    vi.stubGlobal('fetch', f);
    expect(await tryCheapModel('hi', 100)).toBe('ok');
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://ai-gateway.vercel.sh/v1/chat/completions');
    expect(JSON.parse(init.body).model).toBe('anthropic/claude-haiku-5.5');
    expect(init.headers.Authorization).toBe('Bearer vck_x');
  });

  it('treats an account block (401/402/403) like a limit and logs why, without the token', async () => {
    process.env.AI_GATEWAY_API_KEY = 'vck_secret';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const status of [401, 402, 403]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { type: 'byok_requires_paid_credits' } }), { status }),
      ));
      expect((await tryCheapModelDetailed('hello')).status).toBe('limit');
    }
    const logged = log.mock.calls.flat().join(' ');
    expect(logged).toContain('byok_requires_paid_credits');
    expect(logged).toContain('403');
    expect(logged).not.toContain('vck_secret');
    log.mockRestore();
  });

  it('A16: maps 429 to limit, a timeout to timeout, and bad JSON to invalid', async () => {
    process.env.AI_GATEWAY_API_KEY = 'vck_x';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('slow down', { status: 429 })));
    const limited = await tryCheapModelDetailed('hello');
    expect(limited.status).toBe('limit');
    expect(limited.text).toBeNull();
    expect(limited.tokenSource).toBe('estimated');
    expect(limited.usage).toEqual({ input: 2, output: 0 });
    expect(await tryCheapModel('hello')).toBeNull();

    const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(timeout));
    const timedOut = await tryCheapModelDetailed('hello');
    expect(timedOut.status).toBe('timeout');
    expect(timedOut.tokenSource).toBe('estimated');
    expect(timedOut.usage).toEqual({ input: 2, output: 0 });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not-json', { status: 200, headers: { 'Content-Type': 'text/plain' } })));
    const badBody = await tryCheapModelDetailed('hello', {
      jsonSchema: { name: 'note', schema: { type: 'object' } },
    });
    expect(badBody.status).toBe('invalid');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: 'TEST not json' } }],
    }))));
    const badContent = await tryCheapModelDetailed('hello', {
      jsonSchema: { name: 'note', schema: { type: 'object', additionalProperties: false } },
    });
    expect(badContent.status).toBe('invalid');
    expect(badContent.tokenSource).toBe('estimated');
    expect(badContent.usage?.output).toBeGreaterThan(0);
  });

  it('A16: reports gateway usage when present and leaves the old caller contract alone', async () => {
    process.env.AI_GATEWAY_API_KEY = 'vck_x';
    const f = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify({
      choices: [{ message: { content: '{"ok":true}' } }],
      usage: { prompt_tokens: 11, completion_tokens: 4 },
    }))));
    vi.stubGlobal('fetch', f);
    const schema = {
      name: 'note',
      strict: true,
      schema: { type: 'object', additionalProperties: false, properties: { ok: { type: 'boolean' } } },
    };
    const detailed = await tryCheapModelDetailed('hello', { maxTokens: 80, jsonSchema: schema, effort: 'low' });
    expect(detailed).toMatchObject({
      text: '{"ok":true}',
      status: 'ok',
      tokenSource: 'reported',
      usage: { input: 11, output: 4 },
    });
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(body.model).toBe('anthropic/claude-haiku-5.5');
    expect(body.max_tokens).toBe(80);
    expect(body.reasoning_effort).toBe('low');
    expect(body.reasoning).toBeUndefined();
    expect(body.response_format).toEqual({
      type: 'json_schema',
      json_schema: schema,
    });
    expect(await tryCheapModel('hello', 80)).toBe('{"ok":true}');
  });

  it('returns null on HTTP errors, empty text and network failures', async () => {
    process.env.AI_GATEWAY_API_KEY = 'vck_x';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 500 })));
    expect(await tryCheapModel('hi')).toBeNull();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: ' ' } }] }))));
    expect(await tryCheapModel('hi')).toBeNull();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    expect(await tryCheapModel('hi')).toBeNull();
  });
});
