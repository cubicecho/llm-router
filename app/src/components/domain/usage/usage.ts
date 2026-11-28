import type { TokenUsage } from '@llm-router/shared';
import { formatCompact, formatCount, formatDate, joinStats } from '@/lib/format';

/**
 * Words request and token counts as one line.
 *
 * @param usage - The counts.
 * @returns The line, e.g. `42 requests · 1.3M in · 340.1K out`.
 */
export function usageLine(usage: TokenUsage): string {
  return joinStats(
    formatCount(usage.requests, 'request'),
    `${formatCompact(usage.inputTokens)} in`,
    `${formatCompact(usage.outputTokens)} out`,
  );
}

/**
 * Words token counts in full, for a tooltip behind the shortened line.
 *
 * @param usage - The counts.
 * @returns The sentence, e.g. `1,250,300 tokens in, 340,120 tokens out`.
 */
export function exactTokens(usage: TokenUsage): string {
  return `${formatCount(usage.inputTokens, 'token')} in, ${formatCount(usage.outputTokens, 'token')} out`;
}

/** Appended to a bare `YYYY-MM-DD` so it is read as a local date and not as UTC. */
const LOCAL_MIDNIGHT = 'T00:00:00';

/**
 * Words a usage day for a row.
 *
 * @param day - The day as the router names it, `YYYY-MM-DD`.
 * @returns The date in the reader's locale, e.g. `Oct 9, 2026`. Read as a local date, since a bare `YYYY-MM-DD` is
 * parsed as UTC and would show as the day before west of Greenwich.
 */
export function dayLabel(day: string): string {
  return formatDate(`${day}${LOCAL_MIDNIGHT}`);
}
