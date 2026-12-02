import { CardLayout } from '@/components/card-layout';
import {
  curlSnippet,
  envSnippet,
  pythonSnippet,
  type SnippetInput,
  UNUSED_API_KEY,
} from '@/components/domain/endpoint/connect-snippets';
import { endpointUrl } from '@/components/domain/endpoint/endpoint';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Section } from '@/components/section';
import { CodeBlock } from '@/components/ui/code';
import { CopyButton } from '@/components/ui/copy-button';
import { useToast } from '@/components/ui/toast';
import { COPY_FAILED_MESSAGE } from '@/lib/toast';

/** Stands in for a model id when the endpoint serves none yet. */
const MODEL_PLACEHOLDER = '<provider>/<model>';

/** The examples the card shows, in order. */
const SNIPPETS = [
  { title: 'Environment', build: envSnippet },
  { title: 'curl', build: curlSnippet },
  { title: 'Python (openai)', build: pythonSnippet },
] as const;

interface ConnectCardProps {
  /** Path of the endpoint's OpenAI base URL, e.g. `/w/research/v1`. */
  path: string;
  /** A model the endpoint serves, used in the examples; a placeholder stands in when there is none. */
  model?: string;
  /** Line under the card title. */
  description: string;
}

/**
 * Ready-to-paste client configuration for an OpenAI-compatible endpoint. The snippets carry a stand-in API key, since
 * the router checks none yet (#21).
 *
 * @param props.path - Path of the endpoint's OpenAI base URL.
 * @param [props.model] - A model the endpoint serves; a placeholder stands in when there is none.
 * @param props.description - Line under the card title.
 */
export function ConnectCard({ path, model = MODEL_PLACEHOLDER, description }: ConnectCardProps) {
  const toast = useToast();
  const onCopyError = () => toast(COPY_FAILED_MESSAGE);
  const input: SnippetInput = { baseUrl: endpointUrl(path), model };

  return (
    <CardLayout
      level={2}
      title="Connect a client"
      description={description}
      contentSlot={
        <>
          <PropertyList
            contentSlot={
              <PropertyRow
                label="Base URL"
                value={input.baseUrl}
                valueClassName="font-mono break-all"
                actionSlot={
                  <CopyButton variant="ghost" value={input.baseUrl} label="Copy base URL" onError={onCopyError} />
                }
              />
            }
          />
          {SNIPPETS.map(({ title, build }) => (
            <Section
              key={title}
              level={3}
              title={title}
              contentSlot={
                <CodeBlock
                  wrap
                  content={build(input)}
                  actionSlot={
                    <CopyButton
                      variant="ghost"
                      value={build(input)}
                      label={`Copy ${title} snippet`}
                      onError={onCopyError}
                    />
                  }
                />
              }
            />
          ))}
          <p className="text-foreground/60 text-xs">
            The router does not check the API key yet, so any value works. The snippets send "{UNUSED_API_KEY}", since
            most OpenAI clients refuse an empty one.
          </p>
        </>
      }
    />
  );
}
