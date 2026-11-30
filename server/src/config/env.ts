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
  /** How many proxies sit in front of the API (see utils/lifecycle.ts parseTrustProxy). */
  TRUST_PROXY: z.string().optional(),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  /** Without Cloudinary, uploads are stored here (default ./uploads) and served at /api/uploads. */
  UPLOAD_DIR: z.string().optional(),
  /** Web push (mentions and DMs on closed tabs). Generate with `npx web-push generate-vapid-keys`. */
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
