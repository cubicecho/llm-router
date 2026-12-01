import { ErrorCode, HttpStatus } from '@llm-router/shared';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { appRoutes, routerStatus } from '@/storybook/fixtures';
import { apiError, apiRequest, pending } from '@/storybook/mock-api';

const STATUS_ROUTE = 'GET /api/status';
const RESET_USAGE_ROUTE = 'DELETE /api/usage';

const meta = {
  title: 'routes/settings',
  parameters: { route: '/settings', api: appRoutes() },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const ShowsTheRouter: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await expect(await canvas.findByText('0.1.0')).toBeVisible();
    await expect(canvas.getByText('enabled')).toBeVisible();
    await expect(canvas.getByRole('heading', { name: 'Appearance' })).toBeVisible();
    await expect(canvas.getByRole('link', { name: 'Settings', current: 'page' })).toBeVisible();
    await expect(canvasElement.ownerDocument.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  },
};

export const WithAuthOff: Story = {
  parameters: {
    api: {
      ...appRoutes(),
      [STATUS_ROUTE]: routerStatus({ authEnabled: false }),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('disabled')).toBeVisible();
  },
};

export const WhileLoading: Story = {
  parameters: { api: { ...appRoutes(), [STATUS_ROUTE]: pending() } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('heading', { name: 'Router' })).toBeVisible();
    await expect(canvas.queryByText('Version')).not.toBeInTheDocument();
  },
};

export const WhenTheStatusFails: Story = {
  parameters: {
    api: {
      ...appRoutes(),
      [STATUS_ROUTE]: apiError(HttpStatus.InternalServerError, ErrorCode.Internal, 'the database is down'),
    },
  },
  play: async ({ canvasElement }) => {
    const alert = within(await within(canvasElement).findByRole('alert'));
    await expect(alert.getByText('Could not load status')).toBeVisible();
    await expect(alert.getByText('the database is down')).toBeVisible();
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
  },
};

export const ResetsTheUsageCounts: Story = {
  parameters: { api: { ...appRoutes(), [RESET_USAGE_ROUTE]: null } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await canvas.findByRole('button', { name: 'Reset usage' }));
    // It asks first, and says what is lost.
    const dialog = within(await body.findByRole('alertdialog'));
    await expect(dialog.getByText('Reset the usage counts?')).toBeVisible();
    await expect(apiRequest).not.toHaveBeenCalledWith(RESET_USAGE_ROUTE, undefined);
    await userEvent.click(dialog.getByRole('button', { name: 'Reset usage' }));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith(RESET_USAGE_ROUTE, undefined));
    await waitFor(() => expect(body.getByText('Usage counts reset')).toBeVisible());
  },
};

export const KeepsTheCountsWhenTheResetIsCancelled: Story = {
  parameters: { api: { ...appRoutes(), [RESET_USAGE_ROUTE]: null } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await canvas.findByRole('button', { name: 'Reset usage' }));
    const dialog = within(await body.findByRole('alertdialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(body.queryByRole('alertdialog')).not.toBeInTheDocument());
    await expect(apiRequest).not.toHaveBeenCalledWith(RESET_USAGE_ROUTE, undefined);
  },
};

export const WhenAResetFails: Story = {
  parameters: {
    api: {
      ...appRoutes(),
      [RESET_USAGE_ROUTE]: apiError(HttpStatus.InternalServerError, ErrorCode.Internal, 'the database is down'),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await canvas.findByRole('button', { name: 'Reset usage' }));
    await userEvent.click(within(await body.findByRole('alertdialog')).getByRole('button', { name: 'Reset usage' }));
    await waitFor(() => expect(body.getByText('the database is down')).toBeVisible());
  },
};
