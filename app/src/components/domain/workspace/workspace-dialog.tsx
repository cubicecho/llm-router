import { slugify, type WorkspaceStatus, workspaceEndpointPath, workspaceSlugSchema } from '@llm-router/shared';
import { useStore } from '@tanstack/react-form';
import { InputField, SwitchField, useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { FormDialogFooter } from '@/components/layouts/form-dialog-footer';
import { Alert } from '@/components/ui/alert';
import { FormElement } from '@/components/ui/form-element';
import { unsavedChangesOf, useServerError } from '@/lib/form-dialog';
import { NAME_RULE_MESSAGE } from '@/lib/name-rule';
import { useCreateWorkspace, useUpdateWorkspace } from '@/lib/queries';
import { useSuccessToast } from '@/lib/toast';

/** Ties the submit button in the footer to the form in the body. */
const FORM_ID = 'workspace-form';

interface WorkspaceDialogProps {
  /** Whether the dialog is showing. */
  open: boolean;
  /** Called when the dialog asks to open or close. */
  onOpenChange: (open: boolean) => void;
  /** Present when editing an existing workspace; omitted when creating. */
  workspace?: WorkspaceStatus;
  /** Called with the saved workspace before the dialog closes, so a page can follow a rename. */
  onSaved?: (workspace: WorkspaceStatus) => void;
}

/**
 * Dialog that creates a workspace or edits its name, URL slug, description and enabled switch. A new workspace's slug
 * is derived from its name unless one is typed; renaming one keeps its slug, and changing the slug moves its endpoint.
 */
export function WorkspaceDialog({ open, onOpenChange, workspace, onSaved }: WorkspaceDialogProps) {
  const isEdit = workspace !== undefined;
  const create = useCreateWorkspace();
  const update = useUpdateWorkspace();
  const toastSuccess = useSuccessToast();
  const { serverError, submit } = useServerError();

  const form = useAppForm({
    defaultValues: {
      name: workspace?.name ?? '',
      slug: workspace?.slug ?? '',
      description: workspace?.description ?? '',
      enabled: workspace?.enabled ?? true,
    },
    onSubmit: ({ value }) => {
      const name = value.name.trim();
      const slug = value.slug.trim();
      const description = value.description.trim();
      return submit(async () => {
        if (isEdit) {
          // An edit sends the description even when empty: left out, the server would keep the old one.
          const saved = await update.mutateAsync({
            slug: workspace.slug,
            name,
            ...(slug === workspace.slug ? {} : { newSlug: slug }),
            description,
            enabled: value.enabled,
          });
          toastSuccess(`Saved workspace ${saved.name}`);
          onSaved?.(saved);
        } else {
          const saved = await create.mutateAsync({
            name,
            slug: slug || undefined,
            description: description || undefined,
            enabled: value.enabled,
          });
          toastSuccess(`Created workspace ${saved.name}`);
          onSaved?.(saved);
        }
        onOpenChange(false);
      });
    },
  });
  const name = useStore(form.store, (state) => state.values.name);
  const typedSlug = useStore(form.store, (state) => state.values.slug).trim();

  // A new workspace's slug is the name's until one is typed.
  const derivedSlug = slugify(name);
  const slug = typedSlug || (isEdit ? '' : derivedSlug);
  const isSlugValid = workspaceSlugSchema.safeParse(slug).success;
  const isMoved = isEdit && isSlugValid && slug !== workspace.slug;
  const isSlugTyped = isEdit || typedSlug !== '';
  let urlHint = 'Enter a name to generate the URL';
  if (isSlugValid) {
    urlHint = workspaceEndpointPath(slug);
  } else if (isSlugTyped) {
    urlHint = 'Enter a slug that makes a valid URL';
  }

  return (
    <DialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? `Edit ${workspace.name}` : 'New workspace'}
      description="A workspace serves the models of the providers you choose at its own OpenAI base URL."
      hasUnsavedChanges={unsavedChangesOf(form)}
      footerActionsSlot={(close) => (
        <FormDialogFooter
          onCancel={close}
          submitSlot={
            <form.AppForm>
              <form.SubmitButton variant="default" form={FORM_ID} isEdit={isEdit} createLabel="Create workspace" />
            </form.AppForm>
          }
        />
      )}
      contentSlot={
        <FormElement id={FORM_ID} onSubmit={() => form.handleSubmit()} className="gap-5">
          {serverError && (
            <Alert variant="destructive" title="Could not save the workspace" description={serverError} />
          )}

          <InputField
            form={form}
            name="name"
            label="Workspace name"
            required
            placeholder="Research"
            validators={{
              onChangeListenTo: ['slug'],
              onChange: ({ value, fieldApi }) => {
                const hasSlug = fieldApi.form.getFieldValue('slug').trim() !== '' || slugify(value).length > 0;
                return isEdit || hasSlug ? undefined : 'Enter a workspace name that produces a valid URL slug';
              },
            }}
          />

          <InputField
            form={form}
            name="slug"
            label={isEdit ? 'URL slug' : 'URL slug (optional)'}
            required={isEdit}
            placeholder={isEdit ? undefined : derivedSlug || 'research'}
            descriptionClassName="font-mono"
            description={
              <>
                {urlHint}
                {isMoved && ' (changing the slug moves the URL)'}
              </>
            }
            validators={{
              onChange: ({ value }) => {
                const isLeftToTheName = isEdit === false && value.trim() === '';
                return isLeftToTheName || workspaceSlugSchema.safeParse(value.trim()).success
                  ? undefined
                  : NAME_RULE_MESSAGE;
              },
            }}
          />

          <InputField
            form={form}
            name="description"
            label="Description (optional)"
            placeholder="What this workspace is for"
          />

          <SwitchField
            form={form}
            name="enabled"
            label="Enabled"
            description="When off, the workspace's endpoint answers 404 without deleting it."
          />
        </FormElement>
      }
    />
  );
}
