import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: vi.fn() }) }));
vi.mock('./App.tsx', () => ({ default: () => null }));

const pendingKey = 'coppa_pending_invite';
const pendingInvite = { name: 'Tess', email: 'tess@example.test', sessionId: '' };

async function loadApp(search: string, raw: string | null = JSON.stringify(pendingInvite), storageAvailable = true) {
  vi.resetModules();
  const storage = {
    getItem: vi.fn(() => {
      if (!storageAvailable) throw new Error('Storage unavailable');
      return raw;
    }),
    setItem: vi.fn(),
  };
  const history = { replaceState: vi.fn() };
  vi.stubGlobal('sessionStorage', storage);
  vi.stubGlobal('window', { location: { search, pathname: '/' }, history });
  vi.stubGlobal('document', { getElementById: vi.fn() });
  await import('./main');
  return { storage, history };
}

afterEach(() => vi.unstubAllGlobals());

describe('parental consent checkout return', () => {
  it.each(['cs_test_checkout123', 'cs_live_checkout123'])('resumes a pending invite for %s', async (sessionId) => {
    const { storage, history } = await loadApp('?coppa_session=' + sessionId);
    expect(storage.setItem).toHaveBeenCalledWith(pendingKey, JSON.stringify({ ...pendingInvite, sessionId }));
    expect(history.replaceState).toHaveBeenCalledWith({}, '', '/');
  });

  it('preserves a valid pending invite when the return ID is invalid', async () => {
    const existing = JSON.stringify({ ...pendingInvite, sessionId: 'cs_test_checkout123' });
    const { storage } = await loadApp('?coppa_session=unrecognized', existing);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it.each([null, '{broken', '{"name":42,"email":"tess@example.test"}'])(
    'leaves missing or invalid pending state alone (%s)', async (stored) => {
      const { storage } = await loadApp('?coppa_session=cs_test_checkout123', stored);
      expect(storage.setItem).not.toHaveBeenCalled();
    },
  );

  it('tolerates unavailable storage', async () => {
    const { storage } = await loadApp('?coppa_session=cs_test_checkout123', null, false);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('skips storage when there is no checkout return parameter', async () => {
    const { storage } = await loadApp('?view=settings');
    expect(storage.getItem).not.toHaveBeenCalled();
  });
});
