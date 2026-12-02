import { DatabaseBootError, prepareDatabase } from '@cubicecho/server-kit/db';
import { stopOnSignals } from '@cubicecho/server-kit/http';
import {
  databaseUrl,
  dataDir,
  dbConnectTimeoutMs,
  isProduction,
  listenHost,
  listenPort,
  retiredAuthVariables,
} from './config/env.ts';
import { importFiles } from './config/import.ts';
import { openDatabase } from './db/client.ts';
import { createApp } from './http/app.ts';
import { tuneInbound } from './http/tuning.ts';
import { UsageLog } from './usage/log.ts';

/** Prepares the database, starts the HTTP server, and arranges a graceful stop on SIGTERM or SIGINT. */
async function main(): Promise<void> {
  const url = databaseUrl();
  const { db, ensureSchema, close } = openDatabase(url, isProduction());
  // Before migrating, so a server that is too old is refused with nothing changed.
  await prepareDatabase(db, { url, isProduction: isProduction(), connectTimeoutMs: dbConnectTimeoutMs() });
  await ensureSchema();
  await importFiles(db, dataDir());

  const usage = new UsageLog(db);
  const app = createApp({ db, usage });
  const port = listenPort();
  // Unset binds all interfaces (Docker/LAN); set HOST=127.0.0.1 to restrict to localhost.
  const host = listenHost();
  const onListen = () => {
    console.log(`[server] listening on http://${host ?? 'localhost'}:${port}`);
    console.warn(
      '[auth] there is no sign-in yet: anyone who can reach this port can use and change the router. ' +
        'Run it on a trusted network until #21 brings auth back.',
    );
    for (const name of retiredAuthVariables()) {
      console.warn(`[config] ${name} is set, but 2.0 no longer reads it.`);
    }
  };
  const server = host === undefined ? app.listen(port, onListen) : app.listen(port, host, onListen);
  tuneInbound(server);
  stopOnSignals(server, {
    after: async () => {
      await usage.settle();
      await close();
    },
  });
}

main().catch((error: unknown) => {
  if (error instanceof DatabaseBootError) {
    console.error(`[db] ${error.message}`);
  } else {
    console.error('[server] could not start:', error);
  }
  process.exit(1);
});
