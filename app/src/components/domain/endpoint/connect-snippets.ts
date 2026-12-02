/** What a connection snippet is built from. */
export interface SnippetInput {
  /** Absolute OpenAI base URL of the endpoint, ending in `/v1`. */
  baseUrl: string;
  /** A model id to ask for, e.g. `ollama/qwen3:32b`. */
  model: string;
}

/** The `api_key` a snippet carries: the router checks none yet (#21), but OpenAI's SDKs refuse an empty one. */
export const UNUSED_API_KEY = 'unused';

/**
 * Builds a `curl` command that sends one chat completion to an endpoint.
 *
 * @param props.baseUrl - Absolute OpenAI base URL of the endpoint.
 * @param props.model - The model id to ask for.
 * @returns The command, one option per line.
 */
export function curlSnippet({ baseUrl, model }: SnippetInput): string {
  const body = JSON.stringify({ model, messages: [{ role: 'user', content: 'Hello' }] });
  return [`curl ${baseUrl}/chat/completions \\`, `  -H "Content-Type: application/json" \\`, `  -d '${body}'`].join(
    '\n',
  );
}

/**
 * Builds a Python program that sends one chat completion through OpenAI's SDK.
 *
 * @param props.baseUrl - Absolute OpenAI base URL of the endpoint.
 * @param props.model - The model id to ask for.
 * @returns The program.
 */
export function pythonSnippet({ baseUrl, model }: SnippetInput): string {
  return [
    'from openai import OpenAI',
    '',
    `client = OpenAI(base_url="${baseUrl}", api_key="${UNUSED_API_KEY}")`,
    'reply = client.chat.completions.create(',
    `    model="${model}",`,
    '    messages=[{"role": "user", "content": "Hello"}],',
    ')',
    'print(reply.choices[0].message.content)',
  ].join('\n');
}

/**
 * Builds the two environment variables OpenAI's SDKs and most OpenAI-compatible tools read.
 *
 * @param props.baseUrl - Absolute OpenAI base URL of the endpoint.
 * @returns Two `export` lines.
 */
export function envSnippet({ baseUrl }: SnippetInput): string {
  return [`export OPENAI_BASE_URL="${baseUrl}"`, `export OPENAI_API_KEY="${UNUSED_API_KEY}"`].join('\n');
}
