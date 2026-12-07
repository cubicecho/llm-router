import { ErrorCode, HttpStatus } from '@llm-router/shared';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { workspace, workspaceRow } from '@/storybook/fixtures';
import { apiError, apiRequest, pending } from '@/storybook/mock-api';
import { WorkspaceDialog } from './workspace-dialog.tsx';

const CREATE_ROUTE = 'CreateWorkspace';
const UPDATE_ROUTE = 'UpdateWorkspace';
const BACKEND = workspace({ name: 'Backend', slug: 'backend', path: '/w/backend/v1', members: {} });

const routes = {
  // A function, so the answer replaces the meta's and is not merged into it.
  [CREATE_ROUTE]: () => ({ saveWorkspace: workspaceRow(BACKEND) }),
  [UPDATE_ROUTE]: () => ({ saveWorkspace: workspaceRow(workspace()) }),
};

const meta = {
  component: WorkspaceDialog,
  args: { open: true, onOpenChange: fn(), onSaved: fn() },
  parameters: { api: routes },
} satisfies Meta<typeof WorkspaceDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

export const StartsEmpty: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'New workspace' }));
    await expect(dialog.getByRole('textbox', { name: /^Workspace name/ })).toHaveValue('');
    await expect(dialog.getByText('Enter a name to generate the URL')).toBeVisible();
    await expect(dialog.getByRole('switch', { name: 'Enabled' })).toBeChecked();
  },
};

export const CreatesAWorkspace: Story = {
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'New workspace' }));
    await userEvent.type(dialog.getByRole('textbox', { name: /^Workspace name/ }), 'Backend');
    await expect(dialog.getByText('/w/backend/v1')).toBeVisible();
    await userEvent.type(dialog.getByRole('textbox', { name: 'Description (optional)' }), 'Team models');
    await userEvent.click(dialog.getByRole('button', { name: 'Create workspace' }));

    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(CREATE_ROUTE, {
        values: { name: 'Backend', slug: 'backend', description: 'Team models', enabled: true },
      }),
    );
    await waitFor(() => expect(body.getByText('Created workspace Backend')).toBeVisible());
    await expect(args.onSaved).toHaveBeenCalledWith(BACKEND);
    await expect(args.onOpenChange).toHaveBeenCalledWith(false);
  },
};

export const RejectsANameThatMakesNoUrl: Story = {
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'New workspace' }));
    const name = dialog.getByRole('textbox', { name: /^Workspace name/ });
    await userEvent.type(name, '!!!');
    await userEvent.click(dialog.getByRole('button', { name: 'Create workspace' }));
    await expect(await dialog.findByText('Enter a workspace name that produces a valid URL slug')).toBeVisible();
    await expect(name).toBeInvalid();
    await expect(apiRequest).not.toHaveBeenCalledWith(CREATE_ROUTE, expect.anything());
    await expect(args.onOpenChange).not.toHaveBeenCalled();
  },
};

export const EditsAnExistingWorkspace: Story = {
  args: { workspace: workspace() },
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Edit Research' }));
    await expect(dialog.getByRole('textbox', { name: /^Workspace name/ })).toHaveValue('Research');
    await expect(dialog.getByText('/w/research/v1')).toBeVisible();
    await userEvent.click(dialog.getByRole('switch', { name: 'Enabled' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));

    // The members are left out, so the server keeps them.
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(UPDATE_ROUTE, {
        slug: 'research',
        values: { name: 'Research', description: 'Models for the research agents.', enabled: false },
      }),
    );
    await waitFor(() => expect(body.getByText('Saved workspace Research')).toBeVisible());
    await expect(args.onOpenChange).toHaveBeenCalledWith(false);
  },
};

export const ClearsTheDescription: Story = {
  args: { workspace: workspace() },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Edit Research' }));
    await userEvent.clear(dialog.getByRole('textbox', { name: /^Description/ }));
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    // Sent as cleared rather than left out, which the server would read as "keep the old one".
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(
        UPDATE_ROUTE,
        expect.objectContaining({ values: expect.objectContaining({ description: null }) }),
      ),
    );
  },
};

export const TakesATypedSlugOverTheName: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'New workspace' }));
    await userEvent.type(dialog.getByRole('textbox', { name: /^Workspace name/ }), 'Backend');
    await userEvent.type(dialog.getByRole('textbox', { name: /^URL slug/ }), 'be');
    await expect(dialog.getByText('/w/be/v1')).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Create workspace' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(CREATE_ROUTE, { values: expect.objectContaining({ slug: 'be' }) }),
    );
  },
};

export const RejectsASlugThatMakesNoUrl: Story = {
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'New workspace' }));
    await userEvent.type(dialog.getByRole('textbox', { name: /^Workspace name/ }), 'Backend');
    const slug = dialog.getByRole('textbox', { name: /^URL slug/ });
    await userEvent.type(slug, 'Back End');
    await userEvent.click(dialog.getByRole('button', { name: 'Create workspace' }));
    await expect(await dialog.findByText(/^Use lowercase letters, digits, dots/)).toBeVisible();
    await expect(slug).toBeInvalid();
    await expect(apiRequest).not.toHaveBeenCalledWith(CREATE_ROUTE, expect.anything());
    await expect(args.onOpenChange).not.toHaveBeenCalled();
  },
};

export const KeepsTheUrlWhenRenamed: Story = {
  args: { workspace: workspace() },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Edit Research' }));
    await userEvent.type(dialog.getByRole('textbox', { name: /^Workspace name/ }), ' Lab');
    await expect(dialog.getByText('/w/research/v1')).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(UPDATE_ROUTE, {
        slug: 'research',
        values: expect.not.objectContaining({ slug: expect.anything() }),
      }),
    );
  },
};

export const WarnsThatChangingTheSlugMovesTheUrl: Story = {
  args: { workspace: workspace() },
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'Edit Research' }));
    const slug = dialog.getByRole('textbox', { name: /^URL slug/ });
    await expect(slug).toHaveValue('research');
    await userEvent.type(slug, '-lab');
    await expect(dialog.getByText('/w/research-lab/v1 (changing the slug moves the URL)')).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith(UPDATE_ROUTE, {
        slug: 'research',
        values: expect.objectContaining({ slug: 'research-lab' }),
      }),
    );
    await expect(args.onOpenChange).toHaveBeenCalledWith(false);
  },
};

export const ShowsWhyTheServerRefused: Story = {
  parameters: {
    api: {
      ...routes,
      [CREATE_ROUTE]: apiError(HttpStatus.Conflict, ErrorCode.Conflict, 'Workspace "backend" already exists'),
    },
  },
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'New workspace' }));
    await userEvent.type(dialog.getByRole('textbox', { name: /^Workspace name/ }), 'Backend');
    await userEvent.click(dialog.getByRole('button', { name: 'Create workspace' }));
    const alert = within(await dialog.findByRole('alert'));
    await expect(alert.getByText('Workspace "backend" already exists')).toBeVisible();
    // The dialog stays open with what was typed.
    await expect(args.onOpenChange).not.toHaveBeenCalled();
    await expect(dialog.getByRole('textbox', { name: /^Workspace name/ })).toHaveValue('Backend');
  },
};

export const WhileCreating: Story = {
  parameters: { api: { ...routes, [CREATE_ROUTE]: pending() } },
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const dialog = within(await body.findByRole('dialog', { name: 'New workspace' }));
    await userEvent.type(dialog.getByRole('textbox', { name: /^Workspace name/ }), 'Backend');
    await userEvent.click(dialog.getByRole('button', { name: 'Create workspace' }));
    await expect(await dialog.findByRole('button', { name: /Saving…/ })).toBeDisabled();
    await expect(args.onOpenChange).not.toHaveBeenCalled();
  },
};
