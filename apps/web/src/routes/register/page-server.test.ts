// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const registerAccount = vi.fn();
const recordSignupHoneypotHit = vi.fn();
vi.mock('$lib/server/auth/password-access.js', () => ({
  recordSignupHoneypotHit: () => recordSignupHoneypotHit(),
  registerAccount: (...args: unknown[]) => registerAccount(...args),
}));
const sendAccountLink = vi.fn();
vi.mock('$lib/server/email/account-link.js', () => ({
  sendAccountLink: (...args: unknown[]) => sendAccountLink(...args),
}));
const createSession = vi.fn();
const setSessionCookie = vi.fn();

vi.mock('$lib/server/auth/sessions.js', () => ({
  createSession: (...a: unknown[]) => createSession(...a),
  setSessionCookie: (...a: unknown[]) => setSessionCookie(...a),
}));

type Mod = typeof import('./+page.server.js');

async function callLoad(url: string, user: { id: string } | null = null) {
  const { load } = (await import('./+page.server.js')) as Mod;
  const event = {
    locals: { user },
    url: new URL(url),
  } as unknown as Parameters<Mod['load']>[0];
  try {
    return load(event);
  } catch (e) {
    return e as { status: number; location?: string };
  }
}

async function callDefault(fields: Record<string, string>, urlStr = 'http://x/register') {
  const { actions } = (await import('./+page.server.js')) as Mod;
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const event = {
    request: { formData: () => Promise.resolve(fd) } as unknown as Request,
    cookies: {} as unknown,
    url: new URL(urlStr),
  } as unknown as Parameters<Mod['actions']['default']>[0];
  try {
    return await actions.default!(event);
  } catch (e) {
    return e as { status: number; location?: string };
  }
}

beforeEach(() => {
  sendAccountLink.mockReset();
  registerAccount.mockReset();
  recordSignupHoneypotHit.mockReset();
  createSession.mockReset();
  setSessionCookie.mockReset();
});

afterEach(() => {
  vi.resetModules();
});

describe('/register loader', () => {
  it('exposes the next param as /onboarding by default', async () => {
    const data = (await callLoad('http://x/register')) as { next: string };
    expect(data.next).toBe('/onboarding');
  });

  it('redirects an already-signed-in visitor', async () => {
    const res = (await callLoad('http://x/register', { id: 'u1' })) as {
      status: number;
    };
    expect(res.status).toBe(303);
  });
});

describe('/register default action', () => {
  it('creates a session and preserves the onboarding destination when email is limited', async () => {
    sendAccountLink.mockResolvedValueOnce('limited');
    registerAccount.mockResolvedValueOnce({
      status: 'created', user: { id: 'user-1', email: 'new@example.com', displayName: 'New User' },
    });
    createSession.mockResolvedValueOnce({
      token: 'sess',
      expiresAt: new Date(Date.now() + 1000),
    });
    const res = (await callDefault({
      email: 'new@example.com',
      password: 'a-good-long-password',
      displayName: 'New User',
      interests: '',
    })) as { status: number; location: string };
    expect(res.status).toBe(303);
    expect(res.location).toBe('/register?received=1&next=%2Fonboarding');
    expect(sendAccountLink).toHaveBeenCalledWith(expect.objectContaining({ id: 'user-1' }), 'verification');
    expect(setSessionCookie).toHaveBeenCalled();
    expect(recordSignupHoneypotHit).not.toHaveBeenCalled();
  });

  it('counts a filled honeypot and returns the receipt without touching account or IP limits', async () => {
    const res = await callDefault({
      email: 'new@example.com', password: 'a-good-long-password', interests: 'books',
    }, 'http://x/register?next=/library');
    expect(res).toMatchObject({ status: 303, location: '/register?received=1&next=%2Flibrary' });
    expect(recordSignupHoneypotHit).toHaveBeenCalledTimes(1);
    expect(registerAccount).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
    expect(setSessionCookie).not.toHaveBeenCalled();
    expect(sendAccountLink).not.toHaveBeenCalled();
  });

  it('still shows the receipt when a hit has invalid fields and the counter fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      recordSignupHoneypotHit.mockRejectedValueOnce(new Error('Counter unavailable'));
      const res = await callDefault({ interests: 'books' });
      expect(res).toMatchObject({ status: 303, location: '/register?received=1&next=%2Fonboarding' });
      expect(log).toHaveBeenCalledOnce();
      expect(registerAccount).not.toHaveBeenCalled();
      expect(sendAccountLink).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it('shows the same receipt without a session or email for a suppressed signup', async () => {
    registerAccount.mockResolvedValueOnce({ status: 'suppressed' });
    const res = await callDefault({ email: 'another@example.com', password: 'a-good-long-password' });
    expect(res).toMatchObject({ status: 303, location: '/register?received=1&next=%2Fonboarding' });
    expect(createSession).not.toHaveBeenCalled();
    expect(setSessionCookie).not.toHaveBeenCalled();
    expect(sendAccountLink).not.toHaveBeenCalled();
  });

  it('returns 409 when the email is already registered', async () => {
    registerAccount.mockResolvedValueOnce({ status: 'existing' });
    const res = (await callDefault({
      email: 'taken@example.com',
      password: 'a-good-long-password',
    })) as { status: number; data: { ok: boolean; message: string } };
    expect(res.status).toBe(409);
    expect(res.data.message).toMatch(/already exists/i);
    expect(sendAccountLink).not.toHaveBeenCalled();
  });

  it('identifies each invalid field and only returns the non-password values', async () => {
    const values = { email: 'invalid', displayName: 'x'.repeat(81) };
    const res = await callDefault({ ...values, password: 'short' });
    expect(res).toMatchObject({
      status: 400,
      data: {
        errors: {
          email: expect.any(String),
          password: expect.any(String),
          displayName: expect.any(String),
        },
        values,
      },
    });
    expect(JSON.stringify(res)).not.toContain('short');
    expect(registerAccount).not.toHaveBeenCalled();
  });

  it('rejects an empty email', async () => {
    const res = (await callDefault({
      email: '',
      password: 'a-good-long-password',
    })) as { status: number };
    expect(res.status).toBe(400);
  });
});
