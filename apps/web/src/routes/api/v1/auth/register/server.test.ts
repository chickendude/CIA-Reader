// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createSession } from '$lib/server/auth/sessions.js';
import { sendAccountLink } from '$lib/server/email/account-link.js';
import { POST } from './+server.js';

vi.mock('$lib/server/auth/password-access.js', () => ({
  registerAccount: async () => ({ status: 'suppressed' }),
}));
vi.mock('$lib/server/auth/sessions.js', () => ({ createSession: vi.fn(), setSessionCookie: vi.fn() }));
vi.mock('$lib/server/email/account-link.js', () => ({ sendAccountLink: vi.fn() }));

it('acknowledges a suppressed API signup without a session, tokens or email', async () => {
  const request = new Request('https://example.com/api/v1/auth/register', {
    method: 'POST', body: JSON.stringify({ email: 'new@example.com', password: 'reader-password' }),
  });
  const response = await POST({ request } as Parameters<typeof POST>[0]);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(createSession).not.toHaveBeenCalled();
  expect(sendAccountLink).not.toHaveBeenCalled();
});
