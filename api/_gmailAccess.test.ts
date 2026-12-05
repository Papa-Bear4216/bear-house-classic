import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('./_db.js', () => ({ dbGetHouseholdGmailStatus: vi.fn() }));

import { gmailConnectAllowed } from './_gmailAccess';
import { dbGetHouseholdGmailStatus } from './_db.js';

beforeEach(() => {
  vi.resetAllMocks();
  delete process.env.GMAIL_ALLOWED_HOUSEHOLDS;
});

afterEach(() => {
  delete process.env.GMAIL_ALLOWED_HOUSEHOLDS;
});

describe('gmailConnectAllowed', () => {
  it('allows a household on the explicit allowlist without a DB lookup', async () => {
    process.env.GMAIL_ALLOWED_HOUSEHOLDS = 'h1, h2';
    await expect(gmailConnectAllowed('h2')).resolves.toBe(true);
    expect(dbGetHouseholdGmailStatus).not.toHaveBeenCalled();
  });

  it('grandfathers a household that already has a connected Gmail account', async () => {
    vi.mocked(dbGetHouseholdGmailStatus).mockResolvedValue([
      { id: 'm1', gmail_connected_email: null },
      { id: 'm2', gmail_connected_email: 'dad@example.com' },
    ]);
    await expect(gmailConnectAllowed('h9')).resolves.toBe(true);
    expect(dbGetHouseholdGmailStatus).toHaveBeenCalledWith('h9');
  });

  it('denies a household with no connected Gmail account', async () => {
    vi.mocked(dbGetHouseholdGmailStatus).mockResolvedValue([
      { id: 'm1', gmail_connected_email: null },
    ]);
    await expect(gmailConnectAllowed('h9')).resolves.toBe(false);
  });

  it('denies a household with no members at all', async () => {
    vi.mocked(dbGetHouseholdGmailStatus).mockResolvedValue([]);
    await expect(gmailConnectAllowed('h9')).resolves.toBe(false);
  });

  it('fails closed when the status lookup throws', async () => {
    vi.mocked(dbGetHouseholdGmailStatus).mockRejectedValue(new Error('db down'));
    await expect(gmailConnectAllowed('h9')).resolves.toBe(false);
  });
});
