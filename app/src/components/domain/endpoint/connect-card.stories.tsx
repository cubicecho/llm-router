import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { ConnectCard } from './connect-card.tsx';

const meta = {
  component: ConnectCard,
  args: {
    path: '/w/research/v1',
    model: 'ollama/qwen3:32b',
    description: "Point any OpenAI client at this workspace's base URL.",
  },
  decorators: [
    (Story) => (
      <div className="max-w-3xl p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ConnectCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ShowsTheBaseUrlAndASnippetPerClient: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('heading', { name: 'Connect a client', level: 2 })).toBeVisible();
    await expect(canvas.getByText("Point any OpenAI client at this workspace's base URL.")).toBeVisible();
    await expect(canvas.getByText(`${window.location.origin}/w/research/v1`)).toBeVisible();
    for (const name of ['Environment', 'curl', 'Python (openai)']) {
      await expect(canvas.getByRole('heading', { name, level: 3 })).toBeVisible();
      await expect(canvas.getByRole('button', { name: `Copy ${name} snippet` })).toBeVisible();
    }
    await expect(canvas.getByText(/"model":"ollama\/qwen3:32b"/)).toBeVisible();
  },
};

export const ShowsAPlaceholderApiKey: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/OPENAI_API_KEY="unused"/)).toBeVisible();
    await expect(canvas.getByText(/api_key="unused"/)).toBeVisible();
    await expect(canvas.getByText(/does not check the API key yet/)).toBeVisible();
    await expect(canvas.queryByText(/Authorization:/)).not.toBeInTheDocument();
  },
};

export const WithNoModelUsesAPlaceholder: Story = {
  args: { model: undefined },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/model="<provider>\/<model>"/)).toBeVisible();
  },
};
