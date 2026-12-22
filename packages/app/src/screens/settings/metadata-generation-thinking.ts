import type {
  AgentModelDefinition,
  AgentSelectOption,
  ProviderSnapshotEntry,
} from "@getpaseo/protocol/agent-types";
import { findModelByReference } from "@/provider-selection/model-catalog";

export interface MetadataGenerationProviderSelection {
  provider: string;
  model?: string;
  thinkingOptionId?: string;
}

function resolveModel(
  entries: ProviderSnapshotEntry[] | undefined,
  provider: string,
  model: string | undefined,
): AgentModelDefinition | null {
  const models = entries?.find((entry) => entry.provider === provider)?.models ?? null;
  if (!models || models.length === 0) return null;
  if (model?.trim()) return findModelByReference(models, model);
  // An empty model means the provider default; the daemon resolves it the same way.
  return models.find((candidate) => candidate.isDefault) ?? models[0] ?? null;
}

/** Thinking options of the model the metadata generator will run. Empty when unknown. */
export function resolveMetadataThinkingOptions(
  entries: ProviderSnapshotEntry[] | undefined,
  selection: { provider: string; model?: string } | null,
): AgentSelectOption[] {
  if (!selection) return [];
  return resolveModel(entries, selection.provider, selection.model)?.thinkingOptions ?? [];
}

/**
 * Builds the selection written when the user picks a model. The previous thinking option
 * carries over only when the new model offers it; otherwise it falls back to the default.
 */
export function buildMetadataModelSelection(input: {
  entries: ProviderSnapshotEntry[] | undefined;
  provider: string;
  model: string;
  previousThinkingOptionId: string | undefined;
}): MetadataGenerationProviderSelection {
  const thinkingOptions = resolveMetadataThinkingOptions(input.entries, {
    provider: input.provider,
    model: input.model,
  });
  const thinkingOptionId = thinkingOptions.some(
    (option) => option.id === input.previousThinkingOptionId,
  )
    ? input.previousThinkingOptionId
    : undefined;
  return {
    provider: input.provider,
    ...(input.model ? { model: input.model } : {}),
    ...(thinkingOptionId ? { thinkingOptionId } : {}),
  };
}
