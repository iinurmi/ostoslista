import http from 'node:http';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { loadLinkKey } from './linkcrypto.js';

const config = loadConfig();
const db = openDb(config.dbFile);
config.linkKey = loadLinkKey({ envKey: config.linkKeyEnv, dataDir: config.dataDir });
const server = http.createServer(createApp({ db, config }));
server.headersTimeout = 15000;
server.requestTimeout = 30000;

server.listen(config.port, config.host, () => {
  console.log(`App running at ${config.baseUrl} (listening on ${config.host}:${config.port})`);
  const { n } = db.prepare("SELECT COUNT(*) n FROM members WHERE role = 'admin'").get();
  if (!n) console.log('No admin yet. Create one with:  npm run create-admin -- "YourName"');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
