import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./_db.js', () => ({
  dbGetMemberGmailToken: vi.fn(async () => ({ refreshToken: 'r' })),
}));
vi.mock('./_gmail.js', () => ({
  getMemberGmailAccessToken: vi.fn(async () => 'access'),
}));

import { scanMemberGmailDetailed } from './gmail-server-scan';

const reply = (status: number, body: string) => vi.fn(async () => new Response(body, { status }));

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe('scanMemberGmailDetailed error handling', () => {
  it('asks for a reconnect on 401', async () => {
    vi.stubGlobal('fetch', reply(401, ''));
    await expect(scanMemberGmailDetailed('m')).resolves.toMatchObject({ status: 'needs_reconnect' });
  });

  it('asks for a reconnect on a permission 403', async () => {
    vi.stubGlobal('fetch', reply(403, '{"error":{"errors":[{"reason":"insufficientPermissions"}]}}'));
    await expect(scanMemberGmailDetailed('m')).resolves.toMatchObject({ status: 'needs_reconnect' });
  });

  it.each(['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded'])(
    'keeps the connection on a %s 403',
    async (reason) => {
      vi.stubGlobal('fetch', reply(403, `{"error":{"errors":[{"reason":"${reason}"}]}}`));
      await expect(scanMemberGmailDetailed('m')).resolves.toEqual({ status: 'ok', hits: [] });
    },
  );
});
