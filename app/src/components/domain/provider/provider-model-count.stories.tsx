import { ErrorCode, HttpStatus } from '@llm-router/shared';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { appRoutes, LOCAL_MODELS, localProvider, models } from '@/storybook/fixtures';
import { apiError, apiRequest, pending } from '@/storybook/mock-api';
import { ProviderModelCount } from './provider-model-count.tsx';

const MODELS_ROUTE = 'ProviderModels';

const meta = {
  component: ProviderModelCount,
  args: { provider: localProvider() },
  parameters: { api: { ...appRoutes(), [MODELS_ROUTE]: { providerModels: LOCAL_MODELS } } },
} satisfies Meta<typeof ProviderModelCount>;
export default meta;
type Story = StoryObj<typeof meta>;

export const CountsTheModels: Story = {
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('2 models')).toBeVisible();
  },
};

export const WhileChecking: Story = {
  parameters: { api: { [MODELS_ROUTE]: pending() } },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('status')).toHaveTextContent('Checking models…');
  },
};

export const WithNoModels: Story = {
  parameters: { api: { [MODELS_ROUTE]: () => ({ providerModels: models('ollama', []) }) } },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('0 models')).toBeVisible();
  },
};

export const WhenTheProviderCannotBeListed: Story = {
  parameters: {
    api: {
      [MODELS_ROUTE]: () => ({
        providerModels: models('ollama', [], [{ provider: 'ollama', error: 'connect ECONNREFUSED' }]),
      }),
    },
  },
  play: async ({ canvasElement }) => {
    const badge = await within(canvasElement).findByText('listing failed');
    await expect(badge).toBeVisible();
    // The reason is on hover here and in full on the provider's page.
    await expect(badge.closest('[title]')).toHaveAttribute('title', 'connect ECONNREFUSED');
  },
};

export const WhenTheRouterFails: Story = {
  parameters: {
    api: { [MODELS_ROUTE]: apiError(HttpStatus.InternalServerError, ErrorCode.Internal, 'providers are unreadable') },
  },
  play: async ({ canvasElement }) => {
    const badge = await within(canvasElement).findByText('listing failed');
    await expect(badge.closest('[title]')).toHaveAttribute('title', 'providers are unreadable');
  },
};

export const ADisabledProviderIsNotAsked: Story = {
  args: { provider: localProvider({ enabled: false }) },
  play: async ({ canvasElement }) => {
    // The toast stack stays in the page while it is empty, so it is the only thing drawn.
    await expect(canvasElement.querySelectorAll(':scope > :not([data-slot="toast-viewport"])')).toHaveLength(0);
    await expect(apiRequest).not.toHaveBeenCalledWith(MODELS_ROUTE, expect.anything());
  },
};
