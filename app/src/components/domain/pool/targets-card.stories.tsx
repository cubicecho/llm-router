import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { appRoutes, POOL_LOAD, pool, poolId, poolRow, providerId, targetLoad } from '@/storybook/fixtures';
import { apiRequest } from '@/storybook/mock-api';
import { TargetsCard } from './targets-card.tsx';

const SET_TARGETS_ROUTE = 'SetPoolTargets';

const routes = {
  ...appRoutes(),
  [SET_TARGETS_ROUTE]: () => ({ setPoolTargets: poolRow(pool()) }),
};

const meta = {
  component: TargetsCard,
  args: { pool: pool() },
  parameters: { api: routes },
  decorators: [
    (Story) => (
      <div className="max-w-3xl p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TargetsCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ShowsEachTargetWithItsLoad: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const targets = within(canvas.getByRole('list', { name: 'Targets' }));
    await expect(targets.getByText('ollama/qwen3:32b')).toBeVisible();
    await expect(await targets.findByText('3 requests in flight')).toBeVisible();
    await expect(targets.getByText('0 requests in flight')).toBeVisible();
  },
};

export const MarksATargetThePoolSkips: Story = {
  parameters: {
    api: appRoutes({
      poolLoad: {
        targets: [
          ...POOL_LOAD.targets.slice(0, 1),
          targetLoad('openrouter', 'qwen/qwen3-32b', {
            available: false,
            unavailableReason: 'Provider "openrouter" is disabled',
          }),
        ],
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('Provider "openrouter" is disabled, so the pool skips it.')).toBeVisible();
    await expect(canvas.getByText('disabled')).toBeVisible();
  },
};

export const SaysWhyATargetsLastRequestFailed: Story = {
  parameters: {
    api: appRoutes({
      poolLoad: {
        targets: [
          ...POOL_LOAD.targets.slice(0, 1),
          targetLoad('openrouter', 'qwen/qwen3-32b', {
            lastCheckedAt: '2026-10-09T12:00:00.000Z',
            lastOk: false,
            lastFailureAt: '2026-10-09T12:00:00.000Z',
            lastFailure: 'The provider answered 503',
          }),
        ],
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('0 requests in flight · last request failed: The provider answered 503'),
    ).toBeVisible();
    // A failure is reported, but the pool still sends to it.
    await expect(canvas.queryByText('disabled')).not.toBeInTheDocument();
  },
};

export const RemovesATargetAfterAsking: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole('button', { name: 'Remove openrouter/qwen/qwen3-32b' }));
    const confirm = within(
      await body.findByRole('alertdialog', { name: 'Remove openrouter/qwen/qwen3-32b from qwen3?' }),
    );
    await userEvent.click(confirm.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(SET_TARGETS_ROUTE, {
        poolId: poolId('qwen3'),
        targets: [{ providerId: providerId('ollama'), model: 'qwen3:32b' }],
      }),
    );
  },
};

export const WithNoTargets: Story = {
  args: { pool: pool({ targets: [] }) },
  parameters: { api: appRoutes({ poolLoad: { targets: [] } }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('No targets yet. Requests for this pool answer 503 until it has one.')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Add target' })).toBeVisible();
  },
};
