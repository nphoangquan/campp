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

jest.setTimeout(30000);

// Uploads go to a throwaway folder per worker, never to Cloudinary or ./uploads
process.env.UPLOAD_DIR = path.join(os.tmpdir(), `campp-test-uploads-${process.env.JEST_WORKER_ID || '1'}`);
delete process.env.CLOUDINARY_CLOUD_NAME;
