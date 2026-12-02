import { ErrorCode, HttpStatus } from '@llm-router/shared';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { appRoutes, LOCAL_MODELS, pool, poolId, poolRow, providerId } from '@/storybook/fixtures';
import { apiError, apiRequest } from '@/storybook/mock-api';
import { AddTargetDialog } from './add-target-dialog.tsx';

const SET_TARGETS_ROUTE = 'SetPoolTargets';
const ONE_TARGET = pool({ targets: [{ provider: 'ollama', model: 'qwen3:32b' }] });

const routes = {
  ...appRoutes(),
  [SET_TARGETS_ROUTE]: () => ({ setPoolTargets: poolRow(pool()) }),
};

const meta = {
  component: AddTargetDialog,
  args: { open: true, onOpenChange: fn(), pool: ONE_TARGET },
  parameters: { api: routes },
} satisfies Meta<typeof AddTargetDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const AddsAModelOfAProvider: Story = {
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add a target to qwen3' }));
    await userEvent.click(dialog.getByRole('combobox', { name: /Provider/ }));
    await userEvent.click(await body.findByRole('option', { name: 'openrouter' }));
    await userEvent.click(await dialog.findByRole('combobox', { name: /Model/ }));
    await userEvent.click(await body.findByRole('option', { name: 'openai/gpt-5' }));
    // The choice has landed and the list has closed before the dialog is submitted.
    await waitFor(() => expect(dialog.getByRole('combobox', { name: /Model/ })).toHaveTextContent('openai/gpt-5'));
    await userEvent.click(await dialog.findByRole('button', { name: 'Add target' }));

    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(SET_TARGETS_ROUTE, {
        poolId: poolId('qwen3'),
        targets: [
          { providerId: providerId('ollama'), model: 'qwen3:32b' },
          { providerId: providerId('openrouter'), model: 'openai/gpt-5' },
        ],
      }),
    );
    await expect(args.onOpenChange).toHaveBeenCalledWith(false);
  },
};

export const DoesNotOfferAModelThePoolAlreadyHas: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add a target to qwen3' }));
    await userEvent.click(dialog.getByRole('combobox', { name: /Provider/ }));
    await userEvent.click(await body.findByRole('option', { name: 'Ollama' }));
    await userEvent.click(await dialog.findByRole('combobox', { name: /Model/ }));
    await expect(await body.findByRole('option', { name: 'nomic-embed-text' })).toBeVisible();
    await expect(body.queryByRole('option', { name: 'qwen3:32b' })).not.toBeInTheDocument();
  },
};

export const TakesATypedIdWhenTheProviderCannotBeListed: Story = {
  parameters: {
    api: {
      ...routes,
      ProviderModels: (request: { body: { id: string } }) =>
        request.body.id === providerId('openrouter')
          ? apiError(
              HttpStatus.BadGateway,
              ErrorCode.UpstreamFailed,
              'Could not list the models of provider "openrouter"',
            )
          : { providerModels: LOCAL_MODELS },
    },
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add a target to qwen3' }));
    await userEvent.click(dialog.getByRole('combobox', { name: /Provider/ }));
    await userEvent.click(await body.findByRole('option', { name: 'openrouter' }));
    await expect(await dialog.findByText('Could not list the models of openrouter')).toBeVisible();
    await userEvent.type(await dialog.findByRole('textbox', { name: /^Model id/ }), 'qwen/qwen3-32b');
    await userEvent.click(dialog.getByRole('button', { name: 'Add target' }));

    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(SET_TARGETS_ROUTE, {
        poolId: poolId('qwen3'),
        targets: [
          { providerId: providerId('ollama'), model: 'qwen3:32b' },
          { providerId: providerId('openrouter'), model: 'qwen/qwen3-32b' },
        ],
      }),
    );
  },
};

export const AsksForAProviderFirst: Story = {
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add a target to qwen3' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Add target' }));
    await expect(await dialog.findByText('Pick the provider the model runs on')).toBeVisible();
    await expect(apiRequest).not.toHaveBeenCalledWith(SET_TARGETS_ROUTE, expect.anything());
    await expect(args.onOpenChange).not.toHaveBeenCalled();
  },
};
