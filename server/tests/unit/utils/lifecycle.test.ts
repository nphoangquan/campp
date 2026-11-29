/**
 * @file lifecycle.test.ts
 * @description Unit + route test cho health check và cấu hình trust proxy (utils/lifecycle.ts).
 *
 * - parseTrustProxy: đọc TRUST_PROXY (số proxy, true/false, danh sách địa chỉ), mặc định theo NODE_ENV
 * - GET /api/health: 503 khi chưa kết nối MongoDB hoặc đang tắt, kèm lý do; không cần đăng nhập
 */

import request from 'supertest';
import app from '../../../src/app';
import { healthReport, markShuttingDown, parseTrustProxy } from '../../../src/utils/lifecycle';

describe('parseTrustProxy', () => {
  it('defaults to one proxy in production and none elsewhere', () => {
    expect(parseTrustProxy(undefined, 'production')).toBe(1);
    expect(parseTrustProxy('', 'production')).toBe(1);
    expect(parseTrustProxy(undefined, 'development')).toBe(false);
    expect(parseTrustProxy(undefined, 'test')).toBe(false);
  });

  it('reads a number of proxies', () => {
    expect(parseTrustProxy('2', 'production')).toBe(2);
    expect(parseTrustProxy(' 1 ', 'development')).toBe(1);
  });

  it('reads true / false / 0', () => {
    expect(parseTrustProxy('true', 'development')).toBe(true);
    expect(parseTrustProxy('FALSE', 'production')).toBe(false);
    expect(parseTrustProxy('0', 'production')).toBe(false);
  });

  it('passes an address list through', () => {
    expect(parseTrustProxy('loopback, 10.0.0.0/8', 'production')).toBe('loopback, 10.0.0.0/8');
  });
});

describe('GET /api/health', () => {
  it('needs no token and reports 503 while MongoDB is not connected', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ ok: false, status: 'degraded', db: 'disconnected' });
    expect(typeof res.body.uptimeSeconds).toBe('number');
  });

  it('reports shutting-down once a shutdown has started', async () => {
    markShuttingDown();
    expect(healthReport().status).toBe('shutting-down');
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('shutting-down');
  });
});
