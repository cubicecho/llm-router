import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { appRoutes } from '@/storybook/fixtures';

const meta = {
  title: 'routes/root',
  parameters: { route: '/', api: appRoutes() },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const ShowsTheAppFrame: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('navigation', { name: 'Main' })).toBeVisible();
    for (const name of ['Providers', 'Workspaces', 'Settings']) {
      await expect(canvas.getByRole('link', { name })).toBeVisible();
    }
    // The status is drawn in the sidebar and in the narrow-screen bar; one of the two is on screen.
    await waitFor(() =>
      expect(canvas.getAllByText('2 providers · 1 workspace').some((line) => line.checkVisibility())).toBe(true),
    );
    await expect(canvasElement.ownerDocument.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  },
};

export const NavigatesWithTheSidebar: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('link', { name: 'Providers', current: 'page' })).toBeVisible();
    await userEvent.click(canvas.getByRole('link', { name: 'Workspaces' }));
    await expect(await canvas.findByRole('heading', { name: 'Workspaces' })).toBeVisible();
    await expect(canvas.getByRole('link', { name: 'Workspaces', current: 'page' })).toBeVisible();
    await expect(canvas.queryByRole('link', { name: 'Providers', current: 'page' })).not.toBeInTheDocument();

    await userEvent.click(canvas.getByRole('link', { name: 'Settings' }));
    await expect(await canvas.findByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(canvas.getByRole('link', { name: 'Settings', current: 'page' })).toBeVisible();
  },
};
