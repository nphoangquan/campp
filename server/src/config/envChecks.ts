/** Settings that are fine in development but unsafe to ship. Checked only when NODE_ENV=production. */
export const MIN_SECRET_LENGTH = 32;

const PLACEHOLDER = /change[-_ ]?me|your[-_ ]|placeholder|example|xxxx/i;

export const SECRET_HINT =
  "Generate one with: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"";

export interface ProductionEnv {
  NODE_ENV: string;
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  CLIENT_URL: string;
  MONGODB_URI?: string;
  PAYMENT_SANDBOX?: boolean;
}

/**
 * Problems stop a production server from starting (weak, placeholder or shared secrets);
 * warnings are printed but allowed (a localhost CLIENT_URL is normal when running Docker locally).
 */
export function checkProductionEnv(env: ProductionEnv): { problems: string[]; warnings: string[] } {
  const problems: string[] = [];
  const warnings: string[] = [];
  if (env.NODE_ENV !== 'production') return { problems, warnings };

  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
    const value = env[key];
    if (value.length < MIN_SECRET_LENGTH) {
      problems.push(`${key} must be at least ${MIN_SECRET_LENGTH} characters (it is ${value.length}).`);
    } else if (PLACEHOLDER.test(value)) {
      problems.push(`${key} still looks like the example value; use a random secret.`);
    }
  }
  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    problems.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different.');
  }
  if (/change_me/i.test(env.MONGODB_URI ?? '')) {
    problems.push('MONGODB_URI still has the example password; use a random one (also in MONGO_INITDB_ROOT_PASSWORD).');
  }
  if (/localhost|127\.0\.0\.1/.test(env.CLIENT_URL)) {
    warnings.push(
      `CLIENT_URL is "${env.CLIENT_URL}". Fine for a local Docker run; on a real server set it to the public address.`
    );
  }
  if (env.PAYMENT_SANDBOX) {
    warnings.push('PAYMENT_SANDBOX is on: anyone can get Camp Plus with test money. Turn it off before opening.');
  }
  return { problems, warnings };
}
