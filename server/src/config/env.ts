import dotenv from 'dotenv';
import { z } from 'zod';
import { checkProductionEnv, SECRET_HINT } from './envChecks';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.string().default('5000'),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  JWT_ACCESS_SECRET: z.string().min(1, 'JWT_ACCESS_SECRET is required'),
  JWT_REFRESH_SECRET: z.string().min(1, 'JWT_REFRESH_SECRET is required'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  /** Needed to run more than one server (docs/scaling.md); unset = one server, state kept in memory */
  REDIS_URL: z.string().optional(),
  /** How many proxies sit in front of the API (see utils/lifecycle.ts parseTrustProxy). */
  TRUST_PROXY: z.string().optional(),
  /**
   * Where uploads live (services/storage.ts): "local" = UPLOAD_DIR on this server, served at
   * /api/uploads (dev, tests, one-box setups); "s3" = any S3-compatible bucket: Cloudflare R2,
   * AWS S3, Backblaze B2, MinIO.
   */
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  /** local driver: folder for files (default ./uploads) */
  UPLOAD_DIR: z.string().optional(),
  /** s3 driver: e.g. https://<account>.r2.cloudflarestorage.com, or http://minio:9000 */
  S3_ENDPOINT: z.string().optional(),
  /** "auto" for R2 */
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /** "true" for MinIO (bucket in the path instead of the host name) */
  S3_FORCE_PATH_STYLE: z.string().optional(),
  /** Public base URL files are served from (the bucket's custom domain / CDN), no trailing slash */
  STORAGE_PUBLIC_URL: z.string().optional(),
  /** Web push (mentions and DMs on closed tabs). Generate with `npx web-push generate-vapid-keys`. */
  /** Cloudflare Realtime TURN key (uid + secret), see .env.example; unset = STUN only */
  TURN_KEY_ID: z.string().optional(),
  TURN_KEY_API_TOKEN: z.string().optional(),
  /** Error reporting (instrument.ts, docs/monitoring.md); unset = off */
  SENTRY_DSN: z.string().optional(),
  /** Optional version label shown on each report, e.g. the git commit */
  SENTRY_RELEASE: z.string().optional(),
  /** Selling Camp Plus (docs/payments.md). A provider is offered once all of its keys are set. */
  PAYOS_CLIENT_ID: z.string().optional(),
  PAYOS_API_KEY: z.string().optional(),
  PAYOS_CHECKSUM_KEY: z.string().optional(),
  VNPAY_TMN_CODE: z.string().optional(),
  VNPAY_HASH_SECRET: z.string().optional(),
  /** VNPAY's live addresses, given with the live contract; the sandbox ones are built in */
  VNPAY_PAY_URL: z.string().optional(),
  VNPAY_API_URL: z.string().optional(),
  PAYPAL_CLIENT_ID: z.string().optional(),
  PAYPAL_CLIENT_SECRET: z.string().optional(),
  /** "true": VNPAY and PayPal use their test systems. Test money gives real Plus: never on a live site. */
  PAYMENT_SANDBOX: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  /** mailto: or https: contact the push services can reach; defaults to CLIENT_URL when https. */
  VAPID_SUBJECT: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.string().optional(),
  SMTP_SECURE: z.string().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment variables:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

// Production refuses to start with weak or example JWT secrets (tokens could be forged).
const { problems, warnings } = checkProductionEnv(parsed.data);
for (const w of warnings) console.warn(`Warning: ${w}`);
if (problems.length) {
  console.error('Unsafe production settings:');
  for (const p of problems) console.error(`  - ${p}`);
  console.error(SECRET_HINT);
  process.exit(1);
}

export const env = parsed.data;
