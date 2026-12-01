import { PoolAffinity, PoolStrategy } from '@llm-router/shared';
import type { PoolRow, ProviderRow } from '../../db/schema.ts';

const WRITTEN_AT = new Date('2026-01-01T00:00:00Z');

/**
 * Builds an enabled provider at `http://<name>.test/v1`.
 *
 * @param name - Its name; its id is `<name>-id`.
 * @param [overrides] - Columns that differ.
 * @returns The row.
 */
export function providerRow(name: string, overrides: Partial<ProviderRow> = {}): ProviderRow {
  return {
    id: `${name}-id`,
    name,
    displayName: null,
    description: null,
    enabled: true,
    baseUrl: `http://${name}.test/v1`,
    apiKey: null,
    headers: {},
    createdAt: WRITTEN_AT,
    updatedAt: WRITTEN_AT,
    ...overrides,
  };
}

/**
 * Builds an enabled pool, least busy and sticky.
 *
 * @param name - Its name; its id is `<name>-id`.
 * @param [overrides] - Columns that differ.
 * @returns The row.
 */
export function poolRow(name: string, overrides: Partial<PoolRow> = {}): PoolRow {
  return {
    id: `${name}-id`,
    name,
    displayName: null,
    description: null,
    enabled: true,
    strategy: PoolStrategy.LeastBusy,
    affinity: PoolAffinity.Sticky,
    maxLoadFactor: null,
    createdAt: WRITTEN_AT,
    updatedAt: WRITTEN_AT,
    ...overrides,
  };
}
