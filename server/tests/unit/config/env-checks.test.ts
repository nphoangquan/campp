/**
 * @file env-checks.test.ts
 * @description Unit test cho kiểm tra biến môi trường khi chạy production (config/envChecks.ts).
 *
 * - JWT secret phải dài ít nhất 32 ký tự, không phải giá trị mẫu, và hai secret phải khác nhau
 * - CLIENT_URL là localhost chỉ là cảnh báo (chạy Docker trên máy vẫn được)
 * - Ngoài production thì không kiểm tra gì
 */

import { checkProductionEnv, MIN_SECRET_LENGTH } from '../../../src/config/envChecks';

const strong = (c: string) => c.repeat(MIN_SECRET_LENGTH + 8);
const base = {
  NODE_ENV: 'production',
  JWT_ACCESS_SECRET: strong('a1'),
  JWT_REFRESH_SECRET: strong('b2'),
  CLIENT_URL: 'https://camp.example.org',
};

describe('checkProductionEnv', () => {
  it('accepts strong, distinct secrets and a public CLIENT_URL', () => {
    expect(checkProductionEnv(base)).toEqual({ problems: [], warnings: [] });
  });

  it('checks nothing outside production', () => {
    expect(
      checkProductionEnv({ ...base, NODE_ENV: 'development', JWT_ACCESS_SECRET: 'x', JWT_REFRESH_SECRET: 'x' }).problems
    ).toEqual([]);
  });

  it('rejects short secrets', () => {
    const { problems } = checkProductionEnv({ ...base, JWT_ACCESS_SECRET: 'short' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/JWT_ACCESS_SECRET must be at least 32 characters/);
  });

  it('rejects the example values from .env.docker.example', () => {
    const { problems } = checkProductionEnv({
      ...base,
      JWT_ACCESS_SECRET: 'CHANGE_ME_STRONG_RANDOM_SECRET_64_CHARS',
      JWT_REFRESH_SECRET: 'CHANGE_ME_ANOTHER_STRONG_RANDOM_SECRET_64_CHARS',
    });
    expect(problems).toHaveLength(2);
    expect(problems.every((p) => /example value/.test(p))).toBe(true);
  });

  it('rejects the example MongoDB password', () => {
    const uri = (pass: string) => `mongodb://camp:${pass}@mongo:27017/campp?authSource=admin`;
    expect(checkProductionEnv({ ...base, MONGODB_URI: uri('CHANGE_ME_MONGO_PASSWORD') }).problems).toHaveLength(1);
    expect(checkProductionEnv({ ...base, MONGODB_URI: uri('0f3a9c') }).problems).toEqual([]);
  });

  it('rejects the same secret used twice', () => {
    const { problems } = checkProductionEnv({ ...base, JWT_REFRESH_SECRET: base.JWT_ACCESS_SECRET });
    expect(problems).toContain('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different.');
  });

  it('only warns about a localhost CLIENT_URL', () => {
    const { problems, warnings } = checkProductionEnv({ ...base, CLIENT_URL: 'http://localhost:3000' });
    expect(problems).toEqual([]);
    expect(warnings).toHaveLength(1);
  });
});
