import { type LanProvider, slugify } from '@llm-router/shared';
import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { Section } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useLanDiscovery, useProviders } from '@/lib/queries';

/** The header the API key field fills: a provider that needs it is given a key, not an extra header. */
const AUTHORIZATION_HEADER = 'authorization';

/** What picking a found provider fills in on Add provider. The values of the headers it needs are left to the user. */
export interface LanProviderDraft {
  name: string;
  displayName: string;
  baseUrl: string;
  /** `Name: ` lines for each header it needs besides `Authorization`, with the value left blank. */
  headers: string;
}

/**
 * Tells whether a found provider wants a key, which the API key field sends as `Authorization`.
 *
 * @param found - The provider.
 * @returns True when it names `Authorization` among the headers it needs.
 */
function needsKey(found: LanProvider): boolean {
  return found.requiredHeaders.some((header) => header.toLowerCase() === AUTHORIZATION_HEADER);
}

/**
 * Turns a found provider into what Add provider starts from.
 *
 * @param found - The provider another host announces.
 * @returns Its name as a provider name, its instance name to show, its base URL, and the headers it needs, unfilled.
 */
export function draftOf(found: LanProvider): LanProviderDraft {
  const headerNames = found.requiredHeaders.filter((header) => header.toLowerCase() !== AUTHORIZATION_HEADER);
  return {
    name: slugify(found.name),
    displayName: found.name,
    baseUrl: found.baseUrl,
    headers: headerNames.map((header) => `${header}: `).join('\n'),
  };
}

/**
 * Says how many models a found provider lists.
 *
 * @param count - Its model count.
 * @returns "1 model", "3 models".
 */
function modelCountText(count: number): string {
  return count === 1 ? '1 model' : `${count} models`;
}

interface LanProviderPickerProps {
  /** Called with what to fill in when a found provider is picked. */
  onPick: (draft: LanProviderDraft) => void;
}

/**
 * The providers other hosts announce on the local network, as starting points for Add provider. Only offered: anything
 * on the LAN can announce, so nothing is added until the form is submitted. Shows nothing while the router does not
 * look (`MDNS_DISCOVER`), or has found nothing that is not added already.
 */
export function LanProviderPicker({ onPick }: LanProviderPickerProps) {
  const { data: discovery } = useLanDiscovery();
  const { data: providers } = useProviders();
  const added = new Set((providers ?? []).map((provider) => provider.baseUrl));
  const offered = (discovery?.providers ?? []).filter((found) => added.has(found.baseUrl) === false);
  if (discovery?.enabled !== true || offered.length === 0) {
    return null;
  }

  return (
    <Section
      level={3}
      title="Found on your network"
      description="Announced by other hosts. Check one is yours before you add it: anything on the network can announce."
      contentSlot={
        <List
          label="Found on your network"
          contentSlot={offered.map((found) => (
            <ListItem
              key={found.name}
              title={found.name}
              description={<span className="break-all font-mono text-xs">{found.baseUrl}</span>}
              meta={
                <span className="flex flex-wrap items-center justify-end gap-1">
                  {found.modelCount !== null && <span>{modelCountText(found.modelCount)}</span>}
                  {needsKey(found) && <Badge variant="outline">needs a key</Badge>}
                  <Badge variant="outline">{found.kind}</Badge>
                </span>
              }
              actionSlot={
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Use ${found.name}`}
                  onClick={() => onPick(draftOf(found))}
                  content="Use"
                />
              }
            />
          ))}
        />
      }
    />
  );
}
