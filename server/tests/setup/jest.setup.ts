import os from 'os';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.PORT = process.env.PORT || '5001';
process.env.CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/campp-test';
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-access-secret';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret';
process.env.JWT_ACCESS_EXPIRES_IN = process.env.JWT_ACCESS_EXPIRES_IN || '15m';
process.env.JWT_REFRESH_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRES_IN || '7d';

// env.ts also reads server/.env: blank the real keys there (dotenv keeps what is already set), or tests
// could email people, call payment providers or behave differently from CI. A test sets what it needs.
for (const key of [
  'SMTP_HOST',
  'SMTP_USER',
  'SMTP_PASS',
  'TURN_KEY_ID',
  'TURN_KEY_API_TOKEN',
  'VAPID_PUBLIC_KEY',
  'VAPID_PRIVATE_KEY',
  'PAYOS_CLIENT_ID',
  'PAYOS_API_KEY',
  'PAYOS_CHECKSUM_KEY',
  'VNPAY_TMN_CODE',
  'VNPAY_HASH_SECRET',
  'PAYPAL_CLIENT_ID',
  'PAYPAL_CLIENT_SECRET',
  'SENTRY_DSN',
  'REDIS_URL',
]) {
  process.env[key] = '';
}

jest.setTimeout(30000);

// Uploads go to a throwaway folder per worker, never to Cloudinary or ./uploads
process.env.UPLOAD_DIR = path.join(os.tmpdir(), `campp-test-uploads-${process.env.JEST_WORKER_ID || '1'}`);
process.env.STORAGE_DRIVER = 'local';
