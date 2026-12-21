/**
 * @file scrub-event.test.ts
 * @description Báo lỗi gửi lên Sentry không mang dữ liệu cá nhân: cookie, token, body, query, user.
 */
import type { ErrorEvent } from '@sentry/node';
import { scrubEvent } from '../../../src/utils/scrubEvent';

describe('scrubEvent', () => {
  const event = (): ErrorEvent =>
    ({
      type: undefined,
      message: 'boom',
      user: { id: 'u1', email: 'a@b.c', ip_address: '1.2.3.4' },
      extra: { arguments: ['Server error:', { password: 'hunter2' }], other: 1 },
      request: {
        url: 'https://camp.test/api/auth/reset?token=abc',
        query_string: 'token=abc',
        cookies: { refreshToken: 'r' },
        data: { password: 'hunter2' },
        env: { REMOTE_ADDR: '1.2.3.4' },
        headers: { Authorization: 'Bearer x', cookie: 'a=b', 'User-Agent': 'UA', 'x-forwarded-for': '1.2.3.4' },
      },
    }) as ErrorEvent;

  it('drops cookies, body, query, env and user', () => {
    const e = scrubEvent(event());
    expect(e.request?.cookies).toBeUndefined();
    expect(e.request?.data).toBeUndefined();
    expect(e.request?.query_string).toBeUndefined();
    expect(e.request?.env).toBeUndefined();
    expect(e.request?.url).toBe('https://camp.test/api/auth/reset');
    expect(e.user).toBeUndefined();
  });

  it('keeps only harmless headers', () => {
    expect(scrubEvent(event()).request?.headers).toEqual({ 'User-Agent': 'UA' });
  });

  it('drops console arguments but keeps the message and other extras', () => {
    const e = scrubEvent(event());
    expect(e.extra).toEqual({ other: 1 });
    expect(e.message).toBe('boom');
  });

  it('leaves no secret anywhere in the event', () => {
    const text = JSON.stringify(scrubEvent(event()));
    for (const secret of ['hunter2', 'Bearer', 'token=abc', 'a@b.c', '1.2.3.4', 'refreshToken'])
      expect(text).not.toContain(secret);
  });

  it('handles an event without a request', () => {
    expect(scrubEvent({ type: undefined, message: 'x' } as ErrorEvent)).toEqual({ type: undefined, message: 'x' });
  });
});
