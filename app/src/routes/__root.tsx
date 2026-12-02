import { createLink, createRootRoute, Outlet, useLocation } from '@tanstack/react-router';
import { BoxesIcon } from 'lucide-react';
import { AppLayout } from '@/components/layouts/app-layout';
import { AppBarItem, SidebarItem } from '@/components/sidebar';
import { Layers, Server, Settings } from '@/components/ui/icons';
import { useThemePreference } from '@/components/ui/theme-preference';
import { ToastProvider } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { formatCount, joinStats } from '@/lib/format';
import { useRouterStatus } from '@/lib/queries';

/** The root route: the app frame around every page. */
export const Route = createRootRoute({
  component: RootComponent,
});

/** The places of the app, in the order the navigation lists them. */
const NAV_ITEMS = [
  { to: '/', label: 'Providers', icon: Server },
  { to: '/workspaces', label: 'Workspaces', icon: Layers },
  { to: '/pools', label: 'Pools', icon: BoxesIcon },
  { to: '/settings', label: 'Settings', icon: Settings },
] as const;

/** A sidebar item that navigates like a router link. */
const SidebarLink = createLink(SidebarItem);
/** A bar item that navigates like a router link. */
const BarLink = createLink(AppBarItem);

/** The root of every screen: the app frame, with the tooltip and toast providers around it. */
function RootComponent() {
  // Applies the stored theme on every screen and keeps System in step with the device.
  useThemePreference();

  return (
    <TooltipProvider>
      <ToastProvider>
        <AppFrame />
      </ToastProvider>
    </TooltipProvider>
  );
}

/** The app: the layout with its navigation, the provider and workspace counts, and the page. */
function AppFrame() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { data } = useRouterStatus();
  const status = data
    ? joinStats(formatCount(data.providerCount, 'provider'), formatCount(data.workspaceCount, 'workspace'))
    : undefined;
  // Providers owns "/" and the detail pages under /providers; every other place owns the paths under it.
  const isOnProviders = pathname === '/' || pathname.startsWith('/providers/');
  const isActive = (to: string) => (to === '/' ? isOnProviders : pathname === to || pathname.startsWith(`${to}/`));

  return (
    <AppLayout
      sidebarNavSlot={NAV_ITEMS.map(({ to, label, icon: Icon }) => (
        <SidebarLink key={to} to={to} label={label} iconSlot={<Icon />} active={isActive(to)} />
      ))}
      barNavSlot={NAV_ITEMS.map(({ to, label, icon: Icon }) => (
        <BarLink key={to} to={to} label={label} iconSlot={<Icon />} active={isActive(to)} />
      ))}
      status={status}
      contentSlot={<Outlet />}
    />
  );
}
