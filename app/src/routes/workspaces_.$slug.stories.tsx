import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import {
  appRoutes,
  models,
  poolId,
  providerId,
  WORKSPACE_MODELS,
  workspace,
  workspaceId,
  workspaceRow,
} from '@/storybook/fixtures';
import { apiRequest, pending } from '@/storybook/mock-api';

const WORKSPACE_ROUTE = 'Workspace';
const UPDATE_ROUTE = 'UpdateWorkspace';
const SET_MEMBERS_ROUTE = 'SetWorkspaceMembers';
const SET_POOLS_ROUTE = 'SetWorkspacePools';
const DELETE_ROUTE = 'DeleteWorkspace';
const RENAMED = workspace({ name: 'Research Lab', slug: 'research-lab', path: '/w/research-lab/v1' });

const meta = {
  title: 'routes/workspaces-slug',
  parameters: { route: '/workspaces/research', api: appRoutes() },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const ShowsTheWorkspace: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('heading', { name: 'Research', level: 1 })).toBeVisible();
    await expect(canvas.getByText('Models for the research agents.')).toBeVisible();
    await expect(await canvas.findByRole('switch', { name: 'Enabled' })).toBeChecked();
    await expect(await canvas.findByRole('switch', { name: 'Serve Ollama' })).toBeChecked();
    await expect(canvas.getByRole('switch', { name: 'Serve openrouter' })).toBeChecked();
    await expect(await canvas.findByText('openrouter/anthropic/claude-opus-5-5')).toBeVisible();
    // What went through this workspace's endpoint, by the id a client asked for.
    const usage = within(await canvas.findByRole('list', { name: 'Usage by model' }));
    await expect(usage.getByText('ollama/qwen3:32b')).toBeVisible();
    await expect(within(canvas.getByRole('list', { name: 'Usage by day' })).getByText('Oct 8, 2026')).toBeVisible();
    await expect(canvas.getByText('3 models')).toBeVisible();
    await expect(canvas.getByText(`${window.location.origin}/w/research/v1`)).toBeVisible();
    // The examples ask for a model the workspace really serves.
    await expect(canvas.getByText(/model="ollama\/qwen3:32b"/)).toBeVisible();
    await expect(canvas.getByRole('link', { name: 'Workspaces', current: 'page' })).toBeVisible();
    await expect(canvasElement.ownerDocument.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  },
};

export const WhileLoading: Story = {
  parameters: { api: { ...appRoutes(), [WORKSPACE_ROUTE]: pending() } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The title's bar is the only loading state: the body draws no placeholder rows under it.
    await expect(await canvas.findByRole('heading', { level: 1, name: 'Loading…' })).toBeInTheDocument();
    await expect(canvas.queryByRole('heading', { name: 'Overview' })).not.toBeInTheDocument();
    // The way back does not wait for the answer.
    await expect(canvas.getByRole('link', { name: 'Back to workspaces' })).toBeVisible();
  },
};

export const WhenTheWorkspaceDoesNotExist: Story = {
  parameters: {
    // No workspace has the slug, so the router answers none and the page says so.
    route: '/workspaces/missing',
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alert = within(await canvas.findByRole('alert'));
    await expect(alert.getByText('Could not load workspace')).toBeVisible();
    await expect(alert.getByText('Workspace "missing" not found')).toBeVisible();
    await expect(canvas.getByRole('heading', { name: 'missing' })).toBeVisible();
    await expect(canvas.queryByRole('heading', { name: 'Overview' })).not.toBeInTheDocument();
  },
};

export const WithNoMembers: Story = {
  parameters: {
    api: appRoutes({ workspaces: [workspace({ members: {} })], workspaceModels: { research: models('ollama', []) } }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('switch', { name: 'Serve Ollama' })).not.toBeChecked();
    await expect(canvas.getByRole('switch', { name: 'Serve openrouter' })).not.toBeChecked();
    await expect(await canvas.findByText('This workspace serves no models. Switch on a provider above.')).toBeVisible();
    // With nothing served, the examples fall back to a placeholder.
    await expect(canvas.getByText(/model="<provider>\/<model>"/)).toBeVisible();
  },
};

export const SwitchesTheWorkspaceOff: Story = {
  parameters: {
    api: { ...appRoutes(), [UPDATE_ROUTE]: () => ({ updateWorkspace: workspaceRow(workspace({ enabled: false })) }) },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await canvas.findByRole('switch', { name: 'Enabled' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(UPDATE_ROUTE, { slug: 'research', set: { enabled: false } }),
    );
    await waitFor(() => expect(body.getByText('Disabled Research')).toBeVisible());
  },
};

export const SwitchesAMemberOff: Story = {
  parameters: {
    api: { ...appRoutes(), [SET_MEMBERS_ROUTE]: () => ({ setWorkspaceMembers: workspaceRow(workspace()) }) },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('switch', { name: 'Serve Ollama' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(SET_MEMBERS_ROUTE, {
        workspaceId: workspaceId('research'),
        members: [
          { providerId: providerId('ollama'), enabled: false, models: null },
          { providerId: providerId('openrouter'), enabled: true, models: ['anthropic/claude-opus-5-5'] },
        ],
      }),
    );
  },
};

export const ServesAPool: Story = {
  parameters: {
    api: {
      ...appRoutes(),
      [SET_POOLS_ROUTE]: () => ({ setWorkspacePools: workspaceRow(workspace({ pools: ['qwen3'] })) }),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('switch', { name: 'Serve qwen3' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(SET_POOLS_ROUTE, {
        workspaceId: workspaceId('research'),
        poolIds: [poolId('qwen3')],
      }),
    );
    await expect(apiRequest).not.toHaveBeenCalledWith(SET_MEMBERS_ROUTE, expect.anything());
  },
};

export const FollowsANewSlugToTheNewUrl: Story = {
  parameters: {
    api: {
      ...appRoutes({
        workspaces: [workspace(), RENAMED],
        workspaceModels: { research: WORKSPACE_MODELS, 'research-lab': models('ollama', ['qwen3:32b']) },
      }),
      [UPDATE_ROUTE]: () => ({ updateWorkspace: workspaceRow(RENAMED) }),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit' }));
    const dialog = within(await body.findByRole('dialog', { name: 'Edit Research' }));
    await userEvent.type(dialog.getByRole('textbox', { name: /^Workspace name/ }), ' Lab');
    await userEvent.type(dialog.getByRole('textbox', { name: /^URL slug/ }), '-lab');
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(UPDATE_ROUTE, {
        slug: 'research',
        set: {
          name: 'Research Lab',
          slug: 'research-lab',
          description: 'Models for the research agents.',
          enabled: true,
        },
      }),
    );
    await expect(await canvas.findByRole('heading', { name: 'Research Lab', level: 1 })).toBeVisible();
    await expect(await canvas.findByText(`${window.location.origin}/w/research-lab/v1`)).toBeVisible();
  },
};

export const DeletesTheWorkspaceAndGoesBack: Story = {
  parameters: { api: { ...appRoutes(), [DELETE_ROUTE]: { deleteWorkspace: { id: workspaceId('research') } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await canvas.findByRole('button', { name: 'Delete Research' }));
    const confirm = within(await body.findByRole('alertdialog', { name: 'Delete workspace Research?' }));
    await userEvent.click(confirm.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith(DELETE_ROUTE, { slug: 'research' }));
    await expect(await canvas.findByRole('heading', { name: 'Workspaces', level: 1 })).toBeVisible();
  },
};
