/**
 * @file send-rate.test.ts
 * @description Giới hạn gửi tin dồn dập: 5 tin / 5 giây, trả số giây phải chờ và câu nhắc dễ hiểu.
 */
import { sendWait, slowDownMessage } from '../../../src/utils/sendRate';

describe('sendWait', () => {
  it('lets 5 through, then says how long to wait', () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) expect(sendWait('u1', t0 + i * 100)).toBe(0);
    expect(sendWait('u1', t0 + 600)).toBe(5); // window opened at t0, 4.4s left -> 5
    expect(sendWait('u1', t0 + 4_100)).toBe(1);
    expect(sendWait('u1', t0 + 5_000)).toBe(0); // a new window
  });
  it('keeps people apart', () => {
    for (let i = 0; i < 5; i++) sendWait('a', 10);
    expect(sendWait('b', 10)).toBe(0);
  });
  it('speaks plainly', () => {
    expect(slowDownMessage(3)).toMatch(/sending messages a bit fast.*3 seconds/);
    expect(slowDownMessage(1)).toMatch(/1 second\./);
    expect(slowDownMessage(3)).not.toMatch(/rate limit/i);
  });
});
