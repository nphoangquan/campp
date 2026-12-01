/**
 * @file community.test.ts
 * @description Unit test cho các hàm thuần của đợt cài đặt mới: mức thông báo, giờ yên lặng,
 * từ khoá (không phân biệt hoa thường / dấu) và luật AutoMod.
 */
import { fold, inQuietHours, levelFor, matchKeyword, suppressesEveryone } from '../../../src/utils/notifyPrefs';
import { automodVerdict } from '../../../src/utils/automod';

const S = '64b000000000000000000001';
const C = '64b000000000000000000002';

describe('levelFor', () => {
  it('defaults to mentions', () => expect(levelFor({}, S, C)).toBe('mentions'));
  it('uses the server level', () =>
    expect(levelFor({ notificationPrefs: { servers: [{ serverId: S, level: 'all' }] } } as never, S, C)).toBe('all'));
  it('treats a muted server as nothing', () => expect(levelFor({ mutedServers: [S] }, S, C)).toBe('nothing'));
  it('lets a channel setting win over the server', () =>
    expect(
      levelFor({ mutedServers: [S], notificationPrefs: { channels: [{ channelId: C, level: 'all' }] } } as never, S, C)
    ).toBe('all'));
  it('reads suppress @everyone per server', () =>
    expect(
      suppressesEveryone({ servers: [{ serverId: S, level: 'mentions', suppressEveryone: true }] } as never, S)
    ).toBe(true));
});

describe('inQuietHours', () => {
  const at = (iso: string) => new Date(iso);
  const q = (start: string, end: string, timeZone = 'UTC') => ({ quietHours: { enabled: true, start, end, timeZone } });
  it('is off unless enabled', () =>
    expect(inQuietHours({ quietHours: { enabled: false, start: '00:00', end: '23:59', timeZone: 'UTC' } })).toBe(
      false
    ));
  it('handles a window inside one day', () => {
    expect(inQuietHours(q('13:00', '15:00'), at('2026-01-01T14:00:00Z'))).toBe(true);
    expect(inQuietHours(q('13:00', '15:00'), at('2026-01-01T15:00:00Z'))).toBe(false);
  });
  it('handles a window past midnight', () => {
    expect(inQuietHours(q('23:00', '07:00'), at('2026-01-01T23:30:00Z'))).toBe(true);
    expect(inQuietHours(q('23:00', '07:00'), at('2026-01-01T03:00:00Z'))).toBe(true);
    expect(inQuietHours(q('23:00', '07:00'), at('2026-01-01T12:00:00Z'))).toBe(false);
  });
  it('uses the person’s time zone', () => {
    // 16:30 UTC is 23:30 in Ho Chi Minh City
    expect(inQuietHours(q('23:00', '07:00', 'Asia/Ho_Chi_Minh'), at('2026-01-01T16:30:00Z'))).toBe(true);
    expect(inQuietHours(q('23:00', '07:00', 'UTC'), at('2026-01-01T16:30:00Z'))).toBe(false);
  });
  it('never silences on an unknown zone', () => expect(inQuietHours(q('00:00', '23:59', 'Mars/Base'))).toBe(false));
});

describe('keywords', () => {
  it('ignores case and Vietnamese accents', () => {
    expect(fold('Đá Bóng')).toBe('da bong');
    expect(matchKeyword('Tối nay ĐÁ BÓNG không?', ['da bong'])).toBe('da bong');
    expect(matchKeyword('tối nay da bong nhé', ['Đá bóng'])).toBe('Đá bóng');
  });
  it('matches whole words only', () => {
    expect(matchKeyword('valorant tonight', ['val'])).toBeNull();
    expect(matchKeyword('who plays val?', ['val'])).toBe('val');
  });
});

describe('automodVerdict', () => {
  const base = {
    enabled: true,
    blockedWords: [],
    blockLinks: false,
    allowedDomains: [],
    blockInvites: false,
    mentionLimit: 0,
  };
  it('does nothing when off', () =>
    expect(automodVerdict({ ...base, enabled: false, blockedWords: ['x'] }, 'x')).toBeNull());
  it('blocks words without saying which', () => {
    const v = automodVerdict({ ...base, blockedWords: ['scam'] }, 'free SCAM here');
    expect(v?.rule).toBe('word');
    expect(v?.reason).not.toContain('scam');
  });
  it('blocks links except allowed sites and their subdomains', () => {
    const a = { ...base, blockLinks: true, allowedDomains: ['youtube.com'] };
    expect(automodVerdict(a, 'see https://evil.example/x')?.rule).toBe('link');
    expect(automodVerdict(a, 'see https://www.youtube.com/watch?v=1')).toBeNull();
    expect(automodVerdict(a, 'see https://youtube.com.evil.io/')?.rule).toBe('link');
  });
  it('blocks invite links', () =>
    expect(automodVerdict({ ...base, blockInvites: true }, 'join https://camp.app/invite/abc123')?.rule).toBe(
      'invite'
    ));
  it('counts distinct mentions', () => {
    const a = { ...base, mentionLimit: 2 };
    expect(automodVerdict(a, '@a @b')).toBeNull();
    expect(automodVerdict(a, '@a @a @b')).toBeNull();
    expect(automodVerdict(a, '@a @b @c')?.rule).toBe('mentions');
  });
});
