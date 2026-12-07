import { DatabaseBootError, prepareDatabase } from '@cubicecho/server-kit/db';
import { stopOnSignals } from '@cubicecho/server-kit/http';
import {
  databaseUrl,
  dataDir,
  dbConnectTimeoutMs,
  isProduction,
  listenHost,
  listenPort,
  mdnsAdvertise,
  mdnsDiscover,
  retiredAuthVariables,
} from './config/env.ts';
import { importFiles } from './config/import.ts';
import { openDatabase } from './db/client.ts';
import { createRouterAdvertiser, isLoopbackHost, routerInstanceName } from './discovery/advertiser.ts';
import { createLanProviders } from './discovery/lan-providers.ts';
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
  // Offered under Add provider, never added: anything on the LAN can announce.
  const lanProviders = createLanProviders({
    isEnabled: mdnsDiscover(),
    ownName: routerInstanceName(),
    log: (message) => console.log(`[discovery] ${message}`),
  });
  const app = createApp({ db, usage, lanProviders });
  const port = listenPort();
  // Unset binds all interfaces (Docker/LAN); set HOST=127.0.0.1 to restrict to localhost.
  const host = listenHost();
  const isAdvertised = mdnsAdvertise();
  const advertiser = createRouterAdvertiser({
    isEnabled: isAdvertised,
    port,
    listenHost: host,
    log: (message) => console.log(`[discovery] ${message}`),
  });
  const cannotAdvertise = isAdvertised && host !== undefined && isLoopbackHost(host);
  if (cannotAdvertise) {
    console.warn(`[discovery] MDNS_ADVERTISE is on, but the router listens on ${host} only, so it is not announced`);
  }
  const onListen = () => {
    console.log(`[server] listening on http://${host ?? 'localhost'}:${port}`);
    console.warn(
      '[auth] there is no sign-in yet: anyone who can reach this port can use and change the router. ' +
        'Run it on a trusted network until #21 brings auth back.',
    );
    for (const name of retiredAuthVariables()) {
      console.warn(`[config] ${name} is set, but 2.0 no longer reads it.`);
    }
    // After listen, so whoever finds the announcement can already reach /v1.
    void advertiser.sync();
    void lanProviders.start();
  };
  const server = host === undefined ? app.listen(port, onListen) : app.listen(port, host, onListen);
  tuneInbound(server);
  stopOnSignals(server, {
    // First, so the goodbye goes out while the router still answers.
    before: async () => {
      await Promise.all([advertiser.close(), lanProviders.stop()]);
    },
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
