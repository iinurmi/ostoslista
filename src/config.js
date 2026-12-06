// All configuration comes from environment variables (12-factor), so the same code runs
// on a laptop, in Docker on the server, or anywhere else. See .env.example.
import path from 'node:path';

const env = process.env;
const bool = (v, d) => (v === undefined || v === '' ? d : ['1', 'true', 'yes'].includes(String(v).toLowerCase()));

export function loadConfig() {
  // 3100 locally, so it doesn't clash with another app's dev server on 3000. Docker sets PORT=3000.
  const port = Number(env.PORT || 3100);
  const dataDir = env.DATA_DIR || path.resolve('data');
  return {
    port,
    host: env.HOST || '127.0.0.1',
    baseUrl: env.BASE_URL || `http://localhost:${port}`,
    dbFile: path.join(dataDir, 'app.db'),
    dataDir,
    trustProxy: bool(env.TRUST_PROXY, false),
    cookieSecure: env.COOKIE_SECURE === undefined ? undefined : bool(env.COOKIE_SECURE, false),
    linkKeyEnv: env.LINK_KEY || '', // optional; otherwise DATA_DIR/link.key is used (see linkcrypto.js)
  };
}
