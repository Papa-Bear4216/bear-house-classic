import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./householdAuth', () => ({ getAccessToken: async () => 'test-token' }));

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) { this.data.set(key, String(value)); }
  removeItem(key: string) { this.data.delete(key); }
  clear() { this.data.clear(); }
}

describe('Hermes memory outbox', () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    vi.resetModules();
    storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps a failed write in the device outbox and flushes it before loading', async () => {
    let failPost = true;
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST' && failPost) return new Response('', { status: 503 });
      if (init?.method === 'POST') return new Response(JSON.stringify({ ok: true }), { status: 200 });
      return new Response(JSON.stringify({ notes: [{ text: 'Lucy has soccer Tuesday', status: 'active' }] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const memory = await import('./hermesMemory');
    await expect(memory.addHermesMemory('Lucy has soccer Tuesday')).resolves.toBe(false);
    expect(JSON.parse(storage.getItem('hermes_memory_outbox') || '[]')).toHaveLength(1);

    failPost = false;
    await expect(memory.ensureHermesMemoryLoaded()).resolves.toEqual(['Lucy has soccer Tuesday']);
    expect(storage.getItem('hermes_memory_outbox')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('returns true and skips the outbox when the write succeeds', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const memory = await import('./hermesMemory');
    await expect(memory.addHermesMemory('Lucy has soccer Tuesday')).resolves.toBe(true);
    expect(storage.getItem('hermes_memory_outbox')).toBeNull();
    expect(memory.cachedHermesMemory()).toEqual(['Lucy has soccer Tuesday']);
  });

  it('treats a corrupt outbox as empty instead of crashing', async () => {
    storage.setItem('hermes_memory_outbox', '{not json');
    const fetchMock = vi.fn(async () => new Response('', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const memory = await import('./hermesMemory');
    await expect(memory.addHermesMemory('Fresh note')).resolves.toBe(false);
    // The corrupt payload is replaced by a valid outbox holding just the new note.
    expect(JSON.parse(storage.getItem('hermes_memory_outbox') || '[]')).toEqual([
      { text: 'Fresh note' },
    ]);
  });

  it('still reports failure when localStorage itself refuses the outbox write', async () => {
    const throwingStorage = {
      getItem: () => null,
      setItem: () => { throw new Error('storage full'); },
      removeItem: () => {},
    };
    vi.stubGlobal('localStorage', throwingStorage);
    const fetchMock = vi.fn(async () => new Response('', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const memory = await import('./hermesMemory');
    await expect(memory.addHermesMemory('Nowhere to queue')).resolves.toBe(false);
  });

  it('keeps only the entries that still fail when flushing a mixed outbox', async () => {
    storage.setItem('hermes_memory_outbox', JSON.stringify([
      { text: 'first note' },
      { text: 'second note' },
    ]));
    let posts = 0;
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts += 1;
        if (posts === 1) return new Response(JSON.stringify({ ok: true }), { status: 200 });
        return new Response('', { status: 503 });
      }
      return new Response(JSON.stringify({ notes: [] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const memory = await import('./hermesMemory');
    await expect(memory.loadHermesMemory()).resolves.toEqual([]);
    expect(JSON.parse(storage.getItem('hermes_memory_outbox') || '[]')).toEqual([
      { text: 'second note' },
    ]);
  });

  it('loads only active notes and falls back to the cache when the server is down', async () => {
    let failGet = false;
    const fetchMock = vi.fn(async () => {
      if (failGet) throw new Error('offline');
      return new Response(JSON.stringify({ notes: [
        { text: 'active note', status: 'active' },
        { text: 'no status note' },
        { text: 'superseded note', status: 'superseded' },
      ] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const memory = await import('./hermesMemory');
    await expect(memory.loadHermesMemory()).resolves.toEqual(['active note', 'no status note']);
    failGet = true;
    await expect(memory.loadHermesMemory()).resolves.toEqual(['active note', 'no status note']);
    expect(memory.cachedHermesMemory()).toEqual(['active note', 'no status note']);
  });

  it('shares one in-flight load between concurrent callers', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ notes: [{ text: 'shared note', status: 'active' }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const memory = await import('./hermesMemory');
    const [a, b] = await Promise.all([memory.ensureHermesMemoryLoaded(), memory.ensureHermesMemoryLoaded()]);
    expect(a).toEqual(['shared note']);
    expect(b).toEqual(['shared note']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('supersedes the closest-matching note for the subject and leaves the rest alone', async () => {
    const notes = [
      { id: 'n1', text: 'Robin likes tea in the morning', status: 'active', subject_member_id: 'member-1', created_at: '2026-01-01T00:00:00Z' },
      { id: 'n2', text: 'Robin drinks coffee every morning', status: 'active', subject_member_id: 'member-1', created_at: '2026-02-01T00:00:00Z' },
      { id: 'n3', text: 'Robin drinks coffee every morning', status: 'superseded', subject_member_id: 'member-1', created_at: '2026-03-01T00:00:00Z' },
      { id: 'n4', text: 'Robin drinks coffee every morning', status: 'active', subject_member_id: 'member-2', created_at: '2026-02-01T00:00:00Z' },
    ];
    const posts: any[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') posts.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ notes, ok: true }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const memory = await import('./hermesMemory');
    await memory.supersedeClosestMemory('member-1', 'Robin drinks coffee in the morning');
    expect(posts).toEqual([{ action: 'setStatus', id: 'n2', status: 'superseded' }]);
  });

  it('breaks an overlap tie by preferring the newer note', async () => {
    const notes = [
      { id: 'old', text: 'Robin drinks coffee', status: 'active', subject_member_id: 'member-1', created_at: '2026-01-01T00:00:00Z' },
      { id: 'new', text: 'Robin drinks coffee', status: 'active', subject_member_id: 'member-1', created_at: '2026-06-01T00:00:00Z' },
    ];
    const posts: any[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') posts.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ notes, ok: true }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const memory = await import('./hermesMemory');
    await memory.supersedeClosestMemory('member-1', 'Robin drinks coffee daily');
    expect(posts).toEqual([{ action: 'setStatus', id: 'new', status: 'superseded' }]);
  });

  it('does nothing when there is no active note to supersede', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ notes: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const memory = await import('./hermesMemory');
    await memory.supersedeClosestMemory('member-1', 'Robin drinks coffee');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('clears the cache and outbox and tells the server to clear', async () => {
    storage.setItem('hermes_memory_outbox', JSON.stringify([{ text: 'queued note' }]));
    const posts: any[] = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') posts.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ ok: true, notes: [] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const memory = await import('./hermesMemory');
    await memory.addHermesMemory('cached note');
    expect(memory.cachedHermesMemory()).toEqual(['cached note']);
    await memory.clearHermesMemory();
    expect(memory.cachedHermesMemory()).toEqual([]);
    expect(storage.getItem('hermes_memory_outbox')).toBeNull();
    expect(posts).toContainEqual({ action: 'clear' });
  });
});
