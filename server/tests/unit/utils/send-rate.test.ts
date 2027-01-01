/**
 * @file send-rate.test.ts
 * @description Giới hạn gửi tin dồn dập: 5 tin / 5 giây, trả số giây phải chờ và câu nhắc dễ hiểu.
 */
import { sendWait, slowDownMessage } from '../../../src/utils/sendRate';

describe('sendWait', () => {
  afterEach(() => jest.useRealTimers());

  it('lets 5 through, then says how long to wait', async () => {
    jest.useFakeTimers({ now: 1_000_000 });
    for (let i = 0; i < 5; i++) expect(await sendWait('u1')).toBe(0);
    jest.setSystemTime(1_000_600);
    expect(await sendWait('u1')).toBe(5); // 4.4s left -> 5
    jest.setSystemTime(1_004_100);
    expect(await sendWait('u1')).toBe(1);
    jest.setSystemTime(1_005_000);
    expect(await sendWait('u1')).toBe(0); // a new window
  });
  it('keeps people apart', async () => {
    for (let i = 0; i < 5; i++) await sendWait('a');
    expect(await sendWait('b')).toBe(0);
  });
  it('speaks plainly', () => {
    expect(slowDownMessage(3)).toMatch(/sending messages a bit fast.*3 seconds/);
    expect(slowDownMessage(1)).toMatch(/1 second\./);
    expect(slowDownMessage(3)).not.toMatch(/rate limit/i);
  });
});
