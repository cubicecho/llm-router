import { errorMessage } from '../core/errors.ts';
import type { DB } from '../db/client.ts';
import { usage } from '../db/schema.ts';
import { localDay } from './day.ts';
import type { ReportedUsage } from './reader.ts';

/** What a request was served by. */
export interface ServedBy {
  /** The workspace whose endpoint was called; left out for the global endpoint. */
  workspaceId?: string | undefined;
  /** The pool the request named; left out for a model asked for directly. */
  poolId?: string | undefined;
  providerId: string;
  /** The model's id at the provider. */
  upstreamId: string;
}

/**
 * Writes a usage row per answered request.
 *
 * @remarks
 * A row is written after the answer, and no request waits for it. One that cannot be written is logged and lost.
 */
export class UsageLog {
  private readonly db: DB;
  private readonly now: () => Date;
  /** The writes in progress, which `settle` waits for. */
  private readonly writes = new Set<Promise<void>>();

  /**
   * Builds a log with nothing being written.
   *
   * @param db - Where the rows go.
   * @param [now] - Tells the time; a test passes its own clock.
   */
  constructor(db: DB, now: () => Date = () => new Date()) {
    this.db = db;
    this.now = now;
  }

  /**
   * Counts one answered request, under today.
   *
   * @param served - The workspace it came through, and the provider and model that answered.
   * @param [reported] - The token counts the response carried. Left out, only the request is counted.
   */
  record(served: ServedBy, reported?: ReportedUsage): void {
    const write = this.insert(served, reported)
      .catch((error: unknown) => console.warn(`[usage] a request was not counted: ${errorMessage(error)}`))
      .finally(() => this.writes.delete(write));
    this.writes.add(write);
  }

  /** Waits for the writes in progress. Called on shutdown, so the last requests are counted. */
  async settle(): Promise<void> {
    await Promise.all(this.writes);
  }

  /**
   * Writes one row.
   *
   * @param served - What answered.
   * @param reported - The token counts, when there were any.
   */
  private async insert(served: ServedBy, reported: ReportedUsage | undefined): Promise<void> {
    await this.db.insert(usage).values({
      day: localDay(this.now()),
      workspaceId: served.workspaceId ?? null,
      poolId: served.poolId ?? null,
      providerId: served.providerId,
      model: served.upstreamId,
      inputTokens: reported?.inputTokens ?? 0,
      outputTokens: reported?.outputTokens ?? 0,
    });
  }
}
