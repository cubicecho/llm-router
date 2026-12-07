import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DISCOVERY_DEFAULTS, GATEWAY_DEFAULTS, HTTP_DEFAULTS } from '../../core/defaults.ts';
import {
  allowedOrigins,
  databaseUrl,
  dataDir,
  keepAliveTimeoutMs,
  listenHost,
  listenPort,
  mdnsAdvertise,
  mdnsDiscover,
  outboundKeepAliveTimeoutMs,
  responseTimeoutMs,
  retiredAuthVariables,
} from '../env.ts';

describe('dataDir', () => {
  it('is DATA_DIR as an absolute path, or ./data', () => {
    expect(dataDir({ DATA_DIR: '/srv/router' })).toBe('/srv/router');
    expect(dataDir({ DATA_DIR: 'relative' })).toBe(path.resolve('relative'));
    expect(dataDir({})).toBe(path.resolve('./data'));
  });
});

describe('listenPort', () => {
  it('is the default when PORT is unset or empty', () => {
    expect(listenPort({})).toBe(HTTP_DEFAULTS.port);
    expect(listenPort({ PORT: '' })).toBe(HTTP_DEFAULTS.port);
  });

  it('is PORT when that is a port number', () => {
    expect(listenPort({ PORT: '8080' })).toBe(8080);
    expect(listenPort({ PORT: '0' })).toBe(0);
  });

  it('refuses a PORT that is not a port number, naming the value', () => {
    for (const PORT of ['http', '80.5', '-1', '65536']) {
      expect(() => listenPort({ PORT })).toThrow(`PORT is "${PORT}"`);
    }
  });
});

describe('listenHost', () => {
  it('is HOST, or every interface', () => {
    expect(listenHost({ HOST: '127.0.0.1' })).toBe('127.0.0.1');
    expect(listenHost({})).toBeUndefined();
  });
});

describe('retiredAuthVariables', () => {
  it('names LLM_ROUTER_TOKEN and SECURE_LOCAL_NET when they are set', () => {
    expect(retiredAuthVariables({ LLM_ROUTER_TOKEN: 'secret', SECURE_LOCAL_NET: '1' })).toEqual([
      'LLM_ROUTER_TOKEN',
      'SECURE_LOCAL_NET',
    ]);
    expect(retiredAuthVariables({ SECURE_LOCAL_NET: '0' })).toEqual(['SECURE_LOCAL_NET']);
  });

  it('is empty when they are unset or empty', () => {
    expect(retiredAuthVariables({})).toEqual([]);
    expect(retiredAuthVariables({ LLM_ROUTER_TOKEN: '', SECURE_LOCAL_NET: '' })).toEqual([]);
  });
});

describe('keepAliveTimeoutMs', () => {
  it('is HTTP_KEEP_ALIVE_TIMEOUT_MS when that is a whole number from zero up', () => {
    expect(keepAliveTimeoutMs({ HTTP_KEEP_ALIVE_TIMEOUT_MS: '1500' })).toBe(1500);
    expect(keepAliveTimeoutMs({ HTTP_KEEP_ALIVE_TIMEOUT_MS: '0' })).toBe(0);
  });

  it('falls back to the default for anything else', () => {
    for (const HTTP_KEEP_ALIVE_TIMEOUT_MS of [undefined, '', ' ', 'soon', '1.5', '-1']) {
      expect(keepAliveTimeoutMs({ HTTP_KEEP_ALIVE_TIMEOUT_MS })).toBe(HTTP_DEFAULTS.keepAliveTimeoutMs);
    }
  });
});

describe('outboundKeepAliveTimeoutMs', () => {
  it('is HTTP_OUTBOUND_KEEP_ALIVE_TIMEOUT_MS when that is a positive whole number', () => {
    expect(outboundKeepAliveTimeoutMs({ HTTP_OUTBOUND_KEEP_ALIVE_TIMEOUT_MS: '1500' })).toBe(1500);
  });

  it('falls back to the default for zero and anything else', () => {
    for (const HTTP_OUTBOUND_KEEP_ALIVE_TIMEOUT_MS of [undefined, '0', 'soon']) {
      expect(outboundKeepAliveTimeoutMs({ HTTP_OUTBOUND_KEEP_ALIVE_TIMEOUT_MS })).toBe(
        HTTP_DEFAULTS.outboundKeepAliveTimeoutMs,
      );
    }
  });
});

describe('databaseUrl', () => {
  it('is DATABASE_URL, and refuses to go without one', () => {
    expect(databaseUrl({ DATABASE_URL: 'postgres://db/x' })).toBe('postgres://db/x');
    for (const DATABASE_URL of [undefined, '']) {
      expect(() => databaseUrl({ DATABASE_URL })).toThrow('DATABASE_URL is required');
    }
  });
});

describe('responseTimeoutMs', () => {
  it('is RESPONSE_TIMEOUT_MS when that is a positive whole number, or the default', () => {
    expect(responseTimeoutMs({ RESPONSE_TIMEOUT_MS: '30000' })).toBe(30_000);
    for (const RESPONSE_TIMEOUT_MS of [undefined, '', '0', 'soon']) {
      expect(responseTimeoutMs({ RESPONSE_TIMEOUT_MS })).toBe(GATEWAY_DEFAULTS.responseTimeoutMs);
    }
  });
});

describe('allowedOrigins', () => {
  it('is the list in ALLOWED_ORIGINS, without blanks', () => {
    expect(allowedOrigins({ ALLOWED_ORIGINS: 'https://a, ,https://b' })).toEqual(['https://a', 'https://b']);
    expect(allowedOrigins({})).toEqual([]);
  });
});

describe('mdnsAdvertise', () => {
  it('is off unless MDNS_ADVERTISE turns it on', () => {
    expect(DISCOVERY_DEFAULTS.advertise).toBe(false);
    expect(mdnsAdvertise({})).toBe(false);
    expect(mdnsAdvertise({ MDNS_ADVERTISE: '' })).toBe(false);
  });

  it('reads 1, true and yes as on, in any case, and anything else as off', () => {
    for (const MDNS_ADVERTISE of ['1', 'true', ' TRUE ', 'yes']) {
      expect(mdnsAdvertise({ MDNS_ADVERTISE })).toBe(true);
    }
    for (const MDNS_ADVERTISE of ['0', 'false', 'no', 'on?']) {
      expect(mdnsAdvertise({ MDNS_ADVERTISE })).toBe(false);
    }
  });
});

describe('mdnsDiscover', () => {
  it('is off unless MDNS_DISCOVER turns it on, whatever MDNS_ADVERTISE says', () => {
    expect(DISCOVERY_DEFAULTS.discover).toBe(false);
    expect(mdnsDiscover({})).toBe(false);
    expect(mdnsDiscover({ MDNS_DISCOVER: '' })).toBe(false);
    expect(mdnsDiscover({ MDNS_ADVERTISE: 'true' })).toBe(false);
  });

  it('reads 1, true and yes as on, and anything else as off', () => {
    for (const MDNS_DISCOVER of ['1', 'true', ' YES ']) {
      expect(mdnsDiscover({ MDNS_DISCOVER })).toBe(true);
    }
    for (const MDNS_DISCOVER of ['0', 'false', 'off']) {
      expect(mdnsDiscover({ MDNS_DISCOVER })).toBe(false);
    }
  });
});
