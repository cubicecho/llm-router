import { createFileRoute } from '@tanstack/react-router';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { PAGE_BODY_CLASS } from '@/components/layouts/page-body';
import { LoadState } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import { PropertyList, PropertyRow } from '@/components/property-list';
import { Badge } from '@/components/ui/badge';
import { Code } from '@/components/ui/code';
import { Trash2 } from '@/components/ui/icons';
import { ThemePicker } from '@/components/ui/theme-picker';
import { formatDuration } from '@/lib/format';
import { useResetUsage, useRouterStatus } from '@/lib/queries';
import { useApiErrorToast, useSuccessToast } from '@/lib/toast';

/** The `/settings` route. */
export const Route = createFileRoute('/settings')({
  component: SettingsPage,
});

/**
 * The Settings page: router status, the usage reset, and the theme.
 */
function SettingsPage() {
  const status = useRouterStatus();
  const resetUsage = useResetUsage();
  const toastSuccess = useSuccessToast();
  const toastApiError = useApiErrorToast();
  const { data } = status;

  const handleResetUsage = () => {
    resetUsage.mutate(undefined, {
      onSuccess: () => toastSuccess('Usage counts reset'),
      onError: toastApiError,
    });
  };

  return (
    <PageLayout
      title="Settings"
      description="Router status and usage."
      width="prose"
      contentClassName={PAGE_BODY_CLASS}
      contentSlot={
        <>
          <CardLayout
            level={2}
            title="Router"
            contentSlot={
              <>
                <LoadState query={status} what="status" record={data} notFoundLabel="No status" level={3} rows={5} />
                {data && (
                  <PropertyList
                    contentSlot={
                      <>
                        <PropertyRow label="Version" value={data.version} />
                        <PropertyRow label="Uptime" value={formatDuration(data.uptimeSeconds)} />
                        <PropertyRow label="Providers" value={String(data.providerCount)} />
                        <PropertyRow label="Workspaces" value={String(data.workspaceCount)} />
                        <PropertyRow
                          label="Auth"
                          value={
                            data.authEnabled ? (
                              <Badge variant="positive">enabled</Badge>
                            ) : (
                              <Badge variant="warning">disabled</Badge>
                            )
                          }
                          hint={
                            <>
                              The bearer token is set with the <Code>LLM_ROUTER_TOKEN</Code> environment variable. It
                              protects <Code>/graphql</Code> and every <Code>/v1</Code>, and is what a client sends as
                              its OpenAI API key.
                            </>
                          }
                        />
                      </>
                    }
                  />
                )}
              </>
            }
          />

          <CardLayout
            level={2}
            title="Usage"
            description="Request and token counts are kept per provider, model, workspace and day."
            contentSlot={
              <div>
                <ConfirmButton
                  variant="outline"
                  loading={resetUsage.isPending}
                  loadingLabel="Resetting…"
                  title="Reset the usage counts?"
                  description="Every request and token count is set back to zero, for all providers, workspaces and days. This cannot be undone."
                  confirmLabel="Reset usage"
                  onConfirm={handleResetUsage}
                  iconSlot={<Trash2 className="text-negative" />}
                  content="Reset usage"
                />
              </div>
            }
          />

          <CardLayout level={2} title="Appearance" contentSlot={<ThemePicker variant="compact" />} />
        </>
      }
    />
  );
}
