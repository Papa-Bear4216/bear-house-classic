import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initNativeAuthRedirect } from './householdAuth';

const mocks = vi.hoisted(() => ({
  addListener: vi.fn(),
  close: vi.fn(),
  setSession: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capacitor/app', () => ({ App: { addListener: mocks.addListener } }));
vi.mock('@capacitor/browser', () => ({ Browser: { close: mocks.close } }));
vi.mock('./sync', () => ({
  supabase: { auth: { setSession: mocks.setSession } },
  clearLocalHouseholdCache: vi.fn(),
}));

const returnUrl = 'com.bearhouse.app://auth-callback#access_token=fixture-access&refresh_token=fixture-refresh';

describe('native auth redirect lifecycle', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.close.mockResolvedValue(undefined);
    mocks.setSession.mockResolvedValue({ error: null });
  });

  it('removes a late registration and ignores a callback after disposal', async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    let finishRegistration!: (handle: { remove: typeof remove }) => void;
    mocks.addListener.mockReturnValue(new Promise((resolve) => { finishRegistration = resolve; }));

    const dispose = initNativeAuthRedirect();
    const callback = mocks.addListener.mock.calls[0][1];
    dispose();
    finishRegistration({ remove });
    await callback({ url: returnUrl });

    await vi.waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
    expect(mocks.setSession).not.toHaveBeenCalled();
  });

  it('finishes a valid redirect when the native browser is already closed', async () => {
    mocks.addListener.mockResolvedValue({ remove: vi.fn() });
    mocks.close.mockRejectedValueOnce(new Error('Browser is already closed'));
    const dispose = initNativeAuthRedirect();
    const callback = mocks.addListener.mock.calls[0][1];

    await callback({ url: returnUrl });

    expect(mocks.setSession).toHaveBeenCalledWith({
      access_token: 'fixture-access',
      refresh_token: 'fixture-refresh',
    });
    dispose();
  });

  it('handles a session error returned by the auth client', async () => {
    mocks.addListener.mockResolvedValue({ remove: vi.fn() });
    mocks.setSession.mockResolvedValueOnce({ error: new Error('Session expired') });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dispose = initNativeAuthRedirect();
    try {
      await mocks.addListener.mock.calls[0][1]({ url: returnUrl });
      expect(warn).toHaveBeenCalledWith('Could not complete the native sign-in.');
    } finally {
      warn.mockRestore();
      dispose();
    }
  });

  it('ignores a redirect without a refresh token and contains a rejected sign-in', async () => {
    mocks.addListener.mockResolvedValue({ remove: vi.fn() });
    mocks.setSession.mockRejectedValueOnce(new Error('Session exchange failed'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dispose = initNativeAuthRedirect();
    try {
      await mocks.addListener.mock.calls[0][1]({ url: 'com.bearhouse.app://auth-callback#access_token=fixture-access' });
      expect(mocks.setSession).not.toHaveBeenCalled();
      await mocks.addListener.mock.calls[0][1]({ url: returnUrl });
      expect(warn).toHaveBeenCalledWith('Could not complete the native sign-in.');
    } finally {
      warn.mockRestore();
      dispose();
    }
  });
});
