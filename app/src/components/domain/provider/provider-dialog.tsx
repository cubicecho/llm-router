import { httpUrlSchema, type ProviderStatus, providerNameSchema } from '@llm-router/shared';
import { CheckboxField, InputField, SwitchField, TextareaField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { type LanProviderDraft, LanProviderPicker } from '@/components/domain/provider/lan-provider-picker';
import { providerLabel } from '@/components/domain/provider/provider-label';
import { FormDialogFooter } from '@/components/layouts/form-dialog-footer';
import { PasswordField } from '@/components/password-field';
import { Alert } from '@/components/ui/alert';
import { FormElement } from '@/components/ui/form-element';
import { unsavedChangesOf, useServerError } from '@/lib/form-dialog';
import { formatKeyValueLines, parseKeyValueLines } from '@/lib/key-value';
import { NAME_RULE_MESSAGE } from '@/lib/name-rule';
import { useCreateProvider, useUpdateProvider } from '@/lib/queries';
import { useSuccessToast } from '@/lib/toast';

/** Ties the submit button in the footer to the form in the body. */
const FORM_ID = 'provider-form';

interface ProviderDialogProps {
  /** Whether the dialog is showing. */
  open: boolean;
  /** Called when the dialog asks to open or close. */
  onOpenChange: (open: boolean) => void;
  /** Present when editing an existing provider; omitted when adding one. */
  provider?: ProviderStatus;
}

/**
 * Dialog that adds a provider or edits one. The API key is write-only: an edit that leaves it blank keeps the stored
 * key, and the stored key is never shown.
 */
export function ProviderDialog({ open, onOpenChange, provider }: ProviderDialogProps) {
  const isEdit = provider !== undefined;
  const create = useCreateProvider();
  const update = useUpdateProvider();
  const toastSuccess = useSuccessToast();
  const { serverError, submit } = useServerError();

  const form = useAppForm({
    defaultValues: {
      name: provider?.name ?? '',
      displayName: provider?.displayName ?? '',
      baseUrl: provider?.baseUrl ?? '',
      apiKey: '',
      shouldRemoveKey: false,
      headers: formatKeyValueLines(provider?.headers ?? {}),
      description: provider?.description ?? '',
      enabled: provider?.enabled ?? true,
    },
    onSubmit: ({ value }) => {
      const apiKey = value.apiKey.trim();
      const common = {
        baseUrl: value.baseUrl.trim(),
        enabled: value.enabled,
        headers: parseKeyValueLines(value.headers).record,
      };
      return submit(async () => {
        if (isEdit) {
          const keyChange = value.shouldRemoveKey ? { apiKey: null } : {};
          const saved = await update.mutateAsync({
            name: provider.name,
            ...common,
            // An edit sends the texts even when empty, which clears them: left out, the server would keep the old ones.
            displayName: value.displayName.trim(),
            description: value.description.trim(),
            ...(apiKey ? { apiKey } : keyChange),
          });
          toastSuccess(`Saved provider ${providerLabel(saved)}`);
        } else {
          const saved = await create.mutateAsync({
            name: value.name.trim(),
            ...common,
            displayName: value.displayName.trim() || undefined,
            description: value.description.trim() || undefined,
            apiKey: apiKey || undefined,
          });
          toastSuccess(`Added provider ${providerLabel(saved)}`);
        }
        onOpenChange(false);
      });
    },
  });

  /** Fills the form from a provider found on the network. The values of the headers it needs are left to the user. */
  const startFrom = (draft: LanProviderDraft) => {
    form.setFieldValue('name', draft.name);
    form.setFieldValue('displayName', draft.displayName);
    form.setFieldValue('baseUrl', draft.baseUrl);
    form.setFieldValue('headers', draft.headers);
  };

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={isEdit ? `Edit ${providerLabel(provider)}` : 'Add provider'}
      description="A provider is one OpenAI-compatible server. Its models are served as <name>/<model>."
      hasUnsavedChanges={unsavedChangesOf(form)}
      footerActionsSlot={(close) => (
        <FormDialogFooter
          onCancel={close}
          submitSlot={
            <form.AppForm>
              <form.SubmitButton variant="default" form={FORM_ID} isEdit={isEdit} createLabel="Add provider" />
            </form.AppForm>
          }
        />
      )}
      contentSlot={
        <FormElement id={FORM_ID} onSubmit={() => form.handleSubmit()} className="gap-5">
          {serverError && <Alert variant="destructive" title="Could not save the provider" description={serverError} />}

          {isEdit === false && <LanProviderPicker onPick={startFrom} />}

          {isEdit === false && (
            <InputField
              form={form}
              name="name"
              label="Name"
              required
              placeholder="ollama"
              className="font-mono"
              description="The prefix of this provider's model ids. Lowercase letters, digits, dots, dashes and underscores."
              validators={{
                onChange: ({ value }) =>
                  providerNameSchema.safeParse(value.trim()).success ? undefined : NAME_RULE_MESSAGE,
              }}
            />
          )}

          <InputField
            form={form}
            name="baseUrl"
            label="Base URL"
            required
            placeholder="https://api.openai.com/v1"
            className="font-mono"
            description="The OpenAI-compatible base URL, version path included: the router calls <base URL>/models and <base URL>/chat/completions."
            validators={{
              onChange: ({ value }) =>
                httpUrlSchema.safeParse(value.trim()).success ? undefined : 'Enter an http:// or https:// URL',
            }}
          />

          <PasswordField
            form={form}
            name="apiKey"
            label="API key"
            placeholder={
              provider?.apiKeySet ? 'Leave blank to keep the stored key' : 'Leave blank for a server that needs none'
            }
            showLabel="Show API key"
            hideLabel="Hide API key"
            description="Sent to the provider as a bearer token. Stored by the router and never shown again."
          />

          {provider?.apiKeySet === true && (
            <CheckboxField
              form={form}
              name="shouldRemoveKey"
              label="Remove the stored key"
              description="The provider is then called without an Authorization header, unless a new key is entered above."
            />
          )}

          <TextareaField
            form={form}
            name="headers"
            label="Extra headers (Name: value per line)"
            rows={3}
            placeholder="HTTP-Referer: https://example.com"
            className="font-mono"
            description="Sent with every request to this provider. Stored and shown in plain text, so keep secrets in the API key."
            validators={{
              onChange: ({ value }) => parseKeyValueLines(value).errors[0]?.message,
            }}
          />

          <InputField form={form} name="displayName" label="Display name (optional)" placeholder="Ollama" />

          <InputField
            form={form}
            name="description"
            label="Description (optional)"
            placeholder="What this provider is for"
          />

          <SwitchField
            form={form}
            name="enabled"
            label="Enabled"
            description="When off, the provider's models are served nowhere."
          />
        </FormElement>
      }
    />
  );
}
