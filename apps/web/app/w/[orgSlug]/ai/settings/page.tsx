import { can } from "@zion/auth/permissions";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@zion/ui/components/card";
import { Checkbox, Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { EmptyState } from "@zion/ui/components/states";
import { StatusBadge } from "@zion/ui/components/status-badge";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  createAiProvider,
  deleteAiProvider,
  makeDefaultAiModel,
  replaceAiProviderKey,
  saveAiSettings,
  setAiProviderStatus,
  testAiProvider,
  updateAiModel,
} from "@/app/ai-actions";
import { ActionForm } from "@/components/action-form";
import { Disclosure, ListSkeleton, PageHeader, PermissionDenied } from "@/components/page";
import { getAiModels } from "@/lib/ai";
import { apiGet, qs } from "@/lib/api";
import { getWorkspace } from "@/lib/data";
import {
  formatDateTime,
  formatTokens,
  PROVIDER_LABEL,
  PROVIDER_STATUS_TONE,
  label,
} from "@/lib/format";
import type { AiModel, AiProvider } from "@/lib/types";

export const metadata: Metadata = { title: "AI settings" };

type Props = PageProps<"/w/[orgSlug]/ai/settings">;

export default function AiSettingsPage({ params }: Props) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="AI settings"
        description="AI providers, the models people can choose, their prices for cost estimates, and organisation-wide instructions."
      />
      <Suspense fallback={<ListSkeleton rows={6} />}>
        <Settings params={params} />
      </Suspense>
    </div>
  );
}

async function Settings({ params }: Pick<Props, "params">) {
  const { orgSlug } = await params;
  const org = await getWorkspace(orgSlug);
  if (!can(org.role, "credentials.manage")) return <PermissionDenied what="manage AI settings" />;
  const [providers, models, settings] = await Promise.all([
    apiGet<AiProvider[]>(`/ai/providers${qs({ organisationId: org.id })}`),
    getAiModels(org.id),
    apiGet<{ aiInstructions: string }>(`/ai/settings${qs({ organisationId: org.id })}`),
  ]);

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Providers</CardTitle>
          <CardDescription>
            Bring your own API key. Keys are encrypted on the server, never shown again, and used
            only for this organisation. A provider becomes active after a successful test.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {providers.length === 0 ? (
            <EmptyState
              title="No providers yet"
              description="Add Anthropic or OpenAI with an API key from that provider's console."
            />
          ) : (
            providers.map((provider) => <ProviderRow key={provider.id} provider={provider} />)
          )}
          <Disclosure summary="Add a provider">
            <ActionForm
              action={createAiProvider.bind(null, org.id)}
              submitLabel="Add provider"
              resetOnSuccess
            >
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Provider" htmlFor="ai-kind">
                  <Select id="ai-kind" name="kind" defaultValue="anthropic">
                    <option value="anthropic">Anthropic</option>
                    <option value="openai">OpenAI</option>
                    <option value="simulated">Simulated (development only, no key)</option>
                  </Select>
                </Field>
                <Field label="Name" htmlFor="ai-name" hint="Shown in model pickers.">
                  <Input id="ai-name" name="name" required maxLength={80} placeholder="Anthropic" />
                </Field>
                <Field
                  label="API key"
                  htmlFor="ai-key"
                  hint="Not needed for the simulated provider."
                >
                  <Input
                    id="ai-key"
                    name="apiKey"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={500}
                  />
                </Field>
              </div>
            </ActionForm>
          </Disclosure>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Models</CardTitle>
          <CardDescription>
            Enabled models appear in conversation model pickers. Prices are US dollars per million
            tokens and only drive cost estimates and budgets; update them if your contract differs.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2">
          {models.length === 0 ? (
            <EmptyState title="No models" description="Models appear when you add a provider." />
          ) : (
            models.map((model) => <ModelRow key={model.id} model={model} />)
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Organisation instructions</CardTitle>
          <CardDescription>
            Added to every conversation in this organisation, after Zion&apos;s own safety rules and
            before project instructions. Use it for tone, conventions and things the assistant
            should always know. Projects add their own instructions and business rules on the{" "}
            <Link className="text-primary hover:underline" href={`/w/${org.slug}/projects`}>
              project page
            </Link>
            .
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={saveAiSettings.bind(null, org.id)} submitLabel="Save instructions">
            <Textarea
              aria-label="Organisation instructions"
              name="aiInstructions"
              rows={6}
              maxLength={20_000}
              defaultValue={settings.aiInstructions}
            />
          </ActionForm>
        </CardContent>
      </Card>
    </div>
  );
}

function ProviderRow({ provider }: { provider: AiProvider }) {
  return (
    <div className="grid gap-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid flex-1 gap-0.5">
          <span className="text-sm font-medium">{provider.name}</span>
          <span className="text-xs text-muted-foreground">
            {PROVIDER_LABEL[provider.kind]}
            {provider.keyHint && ` · key ${provider.keyHint}`} · {provider.enabledModels} models
            enabled · last tested {formatDateTime(provider.lastValidatedAt)}
          </span>
        </div>
        <StatusBadge tone={PROVIDER_STATUS_TONE[provider.status]}>
          {label(provider.status)}
        </StatusBadge>
        <ActionForm
          action={testAiProvider.bind(null, provider.id)}
          submitLabel="Test"
          pendingLabel="Testing…"
          size="sm"
          variant="outline"
          inline
        />
        {provider.status === "active" && (
          <ActionForm
            action={setAiProviderStatus.bind(null, provider.id, "disabled")}
            submitLabel="Disable"
            size="sm"
            variant="outline"
            inline
            confirm="Disable this provider? Its models stop working until you enable it again."
          />
        )}
        {provider.status === "disabled" && (
          <ActionForm
            action={setAiProviderStatus.bind(null, provider.id, "active")}
            submitLabel="Enable"
            size="sm"
            variant="outline"
            inline
          />
        )}
        <ActionForm
          action={deleteAiProvider.bind(null, provider.id)}
          submitLabel="Remove"
          size="sm"
          variant="ghost"
          inline
          confirm="Remove this provider, its key and its models? Conversations that use it must be deleted first."
        />
      </div>
      {provider.lastError && (
        <p className="text-xs text-destructive">Last test failed: {provider.lastError}</p>
      )}
      {provider.status === "draft" && !provider.lastError && (
        <p className="text-xs text-muted-foreground">Test the provider to activate it.</p>
      )}
      {provider.kind !== "simulated" && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Replace API key</summary>
          <ActionForm
            action={replaceAiProviderKey.bind(null, provider.id)}
            submitLabel="Store new key"
            size="sm"
            resetOnSuccess
            className="mt-2"
          >
            <Input
              aria-label="New API key"
              name="apiKey"
              type="password"
              autoComplete="off"
              spellCheck={false}
              required
              maxLength={500}
            />
          </ActionForm>
        </details>
      )}
    </div>
  );
}

function ModelRow({ model }: { model: AiModel }) {
  const price = (value: number | null) => (value == null ? "" : String(value));
  return (
    <div className="grid gap-2 rounded-md border border-border px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{model.displayName}</span>
        <span className="font-mono text-xs text-muted-foreground">{model.modelId}</span>
        <span className="text-xs text-muted-foreground">
          · {model.providerName} · {formatTokens(model.contextWindow)} context
          {!model.supportsTools && " · no tools"}
        </span>
        {model.isDefault && <StatusBadge tone="success">Default</StatusBadge>}
        {model.providerStatus === "active" && !model.available && (
          <StatusBadge tone="warning">Not offered for this key</StatusBadge>
        )}
        {model.enabled && !model.usable && model.providerStatus === "active" && (
          <StatusBadge tone="neutral">Disabled in this deployment</StatusBadge>
        )}
        {model.enabled && !model.isDefault && (
          <ActionForm
            action={makeDefaultAiModel.bind(null, model.id)}
            submitLabel="Make default"
            size="sm"
            variant="ghost"
            inline
            className="ml-auto"
          />
        )}
      </div>
      <ActionForm
        action={updateAiModel.bind(null, model.id)}
        submitLabel="Save"
        size="sm"
        variant="outline"
        inline
        className="flex-wrap"
      >
        <label className="flex items-center gap-2 text-xs">
          <Checkbox name="enabled" defaultChecked={model.enabled} /> Enabled
        </label>
        <PriceInput name="inputPrice" label="Input" value={price(model.inputPrice)} required />
        <PriceInput name="outputPrice" label="Output" value={price(model.outputPrice)} required />
        <PriceInput name="cacheReadPrice" label="Cache read" value={price(model.cacheReadPrice)} />
        <PriceInput
          name="cacheWritePrice"
          label="Cache write"
          value={price(model.cacheWritePrice)}
        />
      </ActionForm>
    </div>
  );
}

function PriceInput({
  name,
  label: text,
  value,
  required,
}: {
  name: string;
  label: string;
  value: string;
  required?: boolean;
}) {
  return (
    <label className="flex items-center gap-1 text-xs text-muted-foreground">
      {text} $
      <Input
        name={name}
        type="number"
        min={0}
        max={10_000}
        step="any"
        defaultValue={value}
        required={required}
        className="h-8 w-20"
      />
    </label>
  );
}
