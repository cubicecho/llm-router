import { useState } from 'react';
import { CardLayout } from '@/components/card-layout';
import { dayLabel } from '@/components/domain/usage/usage';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { LoadState } from '@/components/load-state';
import { Section } from '@/components/section';
import { Button } from '@/components/ui/button';
import { USAGE_VIEW_DEFAULTS } from '@/lib/defaults';
import { formatCount } from '@/lib/format';
import { type UsageScope, useScopeUsage } from './scope-usage.ts';
import { UsageText } from './usage-text.tsx';

interface UsageCardProps {
  /** The provider, the workspace or the pool to show. */
  scope: UsageScope;
}

/** The line under the card title, by whose usage the card shows. */
const DESCRIPTIONS = {
  provider: 'Requests the provider answered through this router and the tokens it reported for them, in and out.',
  workspace:
    "Requests answered through this workspace's endpoint and the tokens the providers reported for them, in and out.",
  pool: 'Requests that named this pool, by the target that answered each, and the tokens its provider reported, in and out.',
} as const satisfies Record<UsageScope['kind'], string>;

/**
 * What one provider, one workspace's endpoint or one pool has been asked for: the totals, each model that has been called, and
 * each recent day. A model that is no longer listed keeps its row, since its tokens were still spent. The totals are
 * all-time, so they can be more than the days add up to: the router keeps a day's own counts only for a while.
 */
export function UsageCard({ scope }: UsageCardProps) {
  const { query, usage } = useScopeUsage(scope);
  const [isShowingAllDays, setIsShowingAllDays] = useState(false);
  const days = usage?.days ?? [];
  const shownDays = isShowingAllDays ? days : days.slice(0, USAGE_VIEW_DEFAULTS.recentDays);

  return (
    <CardLayout
      level={2}
      title="Usage"
      description={DESCRIPTIONS[scope.kind]}
      contentClassName="gap-3"
      contentSlot={
        <>
          <LoadState
            query={query}
            what="usage"
            record={usage}
            notFoundLabel="No requests yet."
            level={3}
            compact
            rows={1}
          />
          {usage && (
            <>
              <List
                label="Usage by model"
                contentSlot={
                  <>
                    <ListItem
                      title="All models"
                      titleClassName="font-medium"
                      meta={<UsageText usage={usage.totals} />}
                    />
                    {usage.models.map((model) => (
                      <ListItem
                        key={model.id}
                        title={model.id}
                        titleClassName="font-mono"
                        meta={<UsageText usage={model} />}
                      />
                    ))}
                  </>
                }
              />
              {days.length > 0 && (
                <Section
                  level={3}
                  title="By day"
                  contentSlot={
                    <List
                      label="Usage by day"
                      contentSlot={shownDays.map((day) => (
                        <ListItem key={day.day} title={dayLabel(day.day)} meta={<UsageText usage={day} />} />
                      ))}
                    />
                  }
                />
              )}
              {days.length > USAGE_VIEW_DEFAULTS.recentDays && (
                <div>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-expanded={isShowingAllDays}
                    onClick={() => setIsShowingAllDays((shown) => shown === false)}
                    content={
                      isShowingAllDays
                        ? `Show the last ${formatCount(USAGE_VIEW_DEFAULTS.recentDays, 'day')}`
                        : `Show all ${formatCount(days.length, 'day')}`
                    }
                  />
                </div>
              )}
            </>
          )}
        </>
      }
    />
  );
}
