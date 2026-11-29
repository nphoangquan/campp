import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { env } from './config/env';
import { initCloudinary } from './config/cloudinary';
import routes from './routes';
import { errorHandler, notFound } from './middleware/error.middleware';
import { healthReport, parseTrustProxy } from './utils/lifecycle';
import { verifyAccessToken } from './utils/jwt';

initCloudinary();

const app = express();

// Behind Nginx (or any proxy), take the client's address from X-Forwarded-For; otherwise every
// visitor looks like the proxy and shares one rate limit. Set TRUST_PROXY to the number of proxies.
app.set('trust proxy', parseTrustProxy(env.TRUST_PROXY, env.NODE_ENV));

// Health check for Docker / load balancers: before the rate limits, no auth, no logging noise.
// 200 when the API is up and MongoDB is connected; 503 otherwise or while shutting down.
app.get('/api/health', (_req, res) => {
  const report = healthReport();
  res.status(report.ok ? 200 : 503).json(report);
});

// Gzip responses: message and member lists are large JSON that compresses well
app.use(compression());
app.use(helmet());
app.use(
  cors({
    origin: env.CLIENT_URL,
    credentials: true,
  })
);

// Auth: stricter limit 30 req/15min per IP for credential endpoints (login, register, codes).
// Session upkeep (refresh-token needs the httpOnly cookie, /me needs a token) runs on every
// page load, so it falls under the general limit instead of locking people out on reload.
app.use(
  '/api/auth',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    skip: (req) => req.path === '/refresh-token' || req.path === '/me',
    message: { error: 'Too many requests, please try again later' },
    standardHeaders: true,
    legacyHeaders: false,
  })
);

// Link preview: 20 req/min (fetches external URLs)
app.use(
  '/api/link-preview',
  rateLimit({
    windowMs: 60 * 1000,
    max: 20,
    message: { error: 'Too many link preview requests' },
    standardHeaders: true,
    legacyHeaders: false,
  })
);

// Token refresh: its own budget, so a burst of other traffic can never stop a session renewing.
app.use(
  '/api/auth/refresh-token',
  rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    message: { error: 'Too many requests, please try again later' },
    standardHeaders: true,
    legacyHeaders: false,
  })
);

/** Who a request counts against: the signed-in account (verified token), else the client IP. */
function rateKey(req: express.Request): string {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    try {
      return `user:${verifyAccessToken(auth.slice(7)).userId}`;
    } catch {
      /* invalid or expired: fall back to the IP */
    }
  }
  return `ip:${ipKeyGenerator(req.ip ?? '')}`;
}

// General API. A chat client is chatty (opening a server loads the server, channels, members,
// roles, unread counts, messages), so the budget is per account rather than per IP, which also
// keeps people behind one office or campus network from sharing it.
app.use(
  '/api',
  rateLimit({
    windowMs: 60 * 1000,
    limit: (req) => (rateKey(req).startsWith('user:') ? 600 : 300),
    keyGenerator: rateKey,
    skip: (req) => req.path === '/auth/refresh-token',
    message: { error: 'Too many requests, please try again later' },
    standardHeaders: true,
    legacyHeaders: false,
  })
);

app.use(morgan('dev'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use('/api', routes);

app.use(notFound);
app.use(errorHandler);

export default app;
