import { ErrorCode, HttpStatus } from '@llm-router/shared';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import {
  hostedProvider,
  lanDiscovery,
  lanDiscoveryAnswer,
  localProvider,
  providerId,
  providerRow,
} from '@/storybook/fixtures';
import { apiError, apiRequest, pending } from '@/storybook/mock-api';
import { ProviderDialog } from './provider-dialog.tsx';

const CREATE_ROUTE = 'CreateProvider';
const UPDATE_ROUTE = 'UpdateProvider';
const SET_KEY_ROUTE = 'SetProviderApiKey';
const HEADERS = 'Extra headers (Name: value per line)';
const LAN_ROUTE = 'LanDiscovery';

/** The answer of a router that does not look at the network. */
const NOT_LOOKING = { lanDiscovery: lanDiscoveryAnswer(lanDiscovery({ enabled: false, providers: [] })) };

/** The provider the add dialog creates, as the router saves it. */
const added = localProvider({ displayName: undefined, description: undefined });

const routes = {
  Providers: { providers: [providerRow(localProvider())] },
  [LAN_ROUTE]: NOT_LOOKING,
  [CREATE_ROUTE]: { createProvider: providerRow(added) },
  [UPDATE_ROUTE]: { updateProvider: providerRow(hostedProvider()) },
  [SET_KEY_ROUTE]: ({ body }: { body: { id: string } }) => ({
    setProviderApiKey: providerRow(body.id === providerId(added.name) ? added : hostedProvider()),
  }),
};

const meta = {
  component: ProviderDialog,
  args: { open: true, onOpenChange: fn() },
  parameters: { api: routes },
} satisfies Meta<typeof ProviderDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const StartsEmpty: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add provider' }));
    await expect(dialog.getByRole('textbox', { name: /^Name/ })).toHaveValue('');
    await expect(dialog.getByRole('textbox', { name: /^Base URL/ })).toHaveValue('');
    await expect(dialog.getByLabelText('API key')).toHaveValue('');
    await expect(dialog.getByRole('switch', { name: 'Enabled' })).toBeChecked();
    // There is no stored key to remove yet.
    await expect(dialog.queryByRole('checkbox', { name: 'Remove the stored key' })).not.toBeInTheDocument();
  },
};

export const AddsAProvider: Story = {
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add provider' }));
    await userEvent.type(dialog.getByRole('textbox', { name: /^Name/ }), 'ollama');
    await userEvent.type(dialog.getByRole('textbox', { name: /^Base URL/ }), 'http://localhost:11434/v1');
    await userEvent.type(dialog.getByLabelText('API key'), 'sk-secret');
    await userEvent.type(dialog.getByRole('textbox', { name: HEADERS }), 'X-Title: llm-router');
    await userEvent.click(dialog.getByRole('button', { name: 'Add provider' }));

    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(CREATE_ROUTE, {
        values: {
          name: 'ollama',
          baseUrl: 'http://localhost:11434/v1',
          enabled: true,
          headers: { 'X-Title': 'llm-router' },
        },
      }),
    );
    // The key is written apart from the row, which never holds it on the way out.
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(SET_KEY_ROUTE, { id: providerId('ollama'), apiKey: 'sk-secret' }),
    );
    await waitFor(() => expect(body.getByText('Added provider ollama')).toBeVisible());
    await expect(args.onOpenChange).toHaveBeenCalledWith(false);
  },
};

export const RejectsABadNameAndUrl: Story = {
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add provider' }));
    const name = dialog.getByRole('textbox', { name: /^Name/ });
    const url = dialog.getByRole('textbox', { name: /^Base URL/ });
    await userEvent.type(name, 'Open Router');
    await userEvent.type(url, 'localhost:11434');
    await userEvent.type(dialog.getByRole('textbox', { name: HEADERS }), 'no colon here');
    await userEvent.click(dialog.getByRole('button', { name: 'Add provider' }));

    await expect(await dialog.findByText(/^Use lowercase letters, digits, dots/)).toBeVisible();
    await expect(dialog.getByText('Enter an http:// or https:// URL')).toBeVisible();
    await expect(dialog.getByText('Line 1 has no ":" in it.')).toBeVisible();
    await expect(name).toBeInvalid();
    await expect(url).toBeInvalid();
    await expect(apiRequest).not.toHaveBeenCalledWith(CREATE_ROUTE, expect.anything());
    await expect(args.onOpenChange).not.toHaveBeenCalled();
  },
};

export const EditsAProviderAndKeepsItsKey: Story = {
  args: { provider: hostedProvider() },
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Edit openrouter' }));
    // The name is the provider's identity, so an edit does not offer it.
    await expect(dialog.queryByRole('textbox', { name: /^Name/ })).not.toBeInTheDocument();
    await expect(dialog.getByRole('textbox', { name: /^Base URL/ })).toHaveValue('https://openrouter.ai/api/v1');
    // The stored key is never sent to the browser.
    await expect(dialog.getByLabelText('API key')).toHaveValue('');
    await expect(dialog.getByRole('textbox', { name: HEADERS })).toHaveValue('X-Title: llm-router');

    await userEvent.type(dialog.getByRole('textbox', { name: 'Display name (optional)' }), 'OpenRouter');
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(UPDATE_ROUTE, {
        name: 'openrouter',
        set: {
          baseUrl: 'https://openrouter.ai/api/v1',
          enabled: true,
          headers: { 'X-Title': 'llm-router' },
          displayName: 'OpenRouter',
          description: null,
        },
      }),
    );
    await expect(apiRequest).not.toHaveBeenCalledWith(SET_KEY_ROUTE, expect.anything());
    await waitFor(() => expect(body.getByText('Saved provider openrouter')).toBeVisible());
    await expect(args.onOpenChange).toHaveBeenCalledWith(false);
  },
};

export const ReplacesTheStoredKey: Story = {
  args: { provider: hostedProvider() },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Edit openrouter' }));
    await userEvent.type(dialog.getByLabelText('API key'), 'sk-new');
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(SET_KEY_ROUTE, { id: providerId('openrouter'), apiKey: 'sk-new' }),
    );
  },
};

export const RemovesTheStoredKey: Story = {
  args: { provider: hostedProvider() },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Edit openrouter' }));
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Remove the stored key' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(SET_KEY_ROUTE, { id: providerId('openrouter'), apiKey: null }),
    );
  },
};

export const ShowsWhyTheServerRefused: Story = {
  parameters: {
    api: {
      ...routes,
      [CREATE_ROUTE]: apiError(HttpStatus.Conflict, ErrorCode.Conflict, 'Provider "ollama" already exists'),
    },
  },
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add provider' }));
    await userEvent.type(dialog.getByRole('textbox', { name: /^Name/ }), 'ollama');
    await userEvent.type(dialog.getByRole('textbox', { name: /^Base URL/ }), 'http://localhost:11434/v1');
    await userEvent.click(dialog.getByRole('button', { name: 'Add provider' }));
    const alert = within(await dialog.findByRole('alert'));
    await expect(alert.getByText('Could not save the provider')).toBeVisible();
    await expect(alert.getByText('Provider "ollama" already exists')).toBeVisible();
    // The dialog stays open with what was typed.
    await expect(args.onOpenChange).not.toHaveBeenCalled();
    await expect(dialog.getByRole('textbox', { name: /^Name/ })).toHaveValue('ollama');
  },
};

export const WhileSaving: Story = {
  parameters: { api: { ...routes, [CREATE_ROUTE]: pending() } },
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add provider' }));
    await userEvent.type(dialog.getByRole('textbox', { name: /^Name/ }), 'ollama');
    await userEvent.type(dialog.getByRole('textbox', { name: /^Base URL/ }), 'http://localhost:11434/v1');
    await userEvent.click(dialog.getByRole('button', { name: 'Add provider' }));
    await expect(await dialog.findByRole('button', { name: /Saving…/ })).toBeDisabled();
    await expect(args.onOpenChange).not.toHaveBeenCalled();
  },
};

export const StartsFromAProviderFoundOnTheNetwork: Story = {
  parameters: { api: { ...routes, [LAN_ROUTE]: { lanDiscovery: lanDiscoveryAnswer(lanDiscovery()) } } },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add provider' }));
    await expect(await dialog.findByRole('heading', { name: 'Found on your network' })).toBeVisible();
    // An agent host is offered like any other, with its kind shown.
    await expect(dialog.getByText('agents')).toBeVisible();
    await expect(dialog.getByText('needs a key')).toBeVisible();
    await expect(dialog.getByText('3 models')).toBeVisible();

    await userEvent.click(dialog.getByRole('button', { name: 'Use Agents on gpu-box' }));
    await expect(dialog.getByRole('textbox', { name: /^Name/ })).toHaveValue('agents-on-gpu-box');
    await expect(dialog.getByRole('textbox', { name: /^Base URL/ })).toHaveValue('http://192.168.1.30:4000/v1');
    await expect(dialog.getByRole('textbox', { name: 'Display name (optional)' })).toHaveValue('Agents on gpu-box');
    // The header it needs is named and its value left to the user; Authorization is the API key field's.
    await expect(dialog.getByRole('textbox', { name: HEADERS })).toHaveValue('X-Workspace: ');
    await expect(dialog.getByLabelText('API key')).toHaveValue('');
    // Picking only fills the form: nothing is added until it is submitted.
    await expect(apiRequest).not.toHaveBeenCalledWith(CREATE_ROUTE, expect.anything());
  },
};

export const LeavesOutAFoundProviderAlreadyAdded: Story = {
  parameters: {
    api: {
      ...routes,
      Providers: {
        providers: [providerRow(localProvider({ name: 'llama', baseUrl: 'http://192.168.1.30:8080/v1' }))],
      },
      [LAN_ROUTE]: { lanDiscovery: lanDiscoveryAnswer(lanDiscovery()) },
    },
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add provider' }));
    await expect(await dialog.findByRole('button', { name: 'Use Agents on gpu-box' })).toBeVisible();
    await expect(dialog.queryByRole('button', { name: 'Use llama.cpp on gpu-box' })).not.toBeInTheDocument();
  },
};

export const OffersNothingWhileTheRouterDoesNotLook: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Add provider' }));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith(LAN_ROUTE, expect.anything()));
    await expect(dialog.queryByRole('heading', { name: 'Found on your network' })).not.toBeInTheDocument();
  },
};
