import type { ProviderSnapshotEntry } from "@getpaseo/protocol/agent-types";
import { describe, expect, it } from "vitest";
import {
  buildMetadataModelSelection,
  resolveMetadataThinkingOptions,
} from "./metadata-generation-thinking";

const ENTRIES: ProviderSnapshotEntry[] = [
  {
    provider: "claude",
    status: "ready",
    enabled: true,
    models: [
      {
        provider: "claude",
        id: "sonnet",
        label: "Sonnet",
        isDefault: true,
        thinkingOptions: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
        ],
      },
      {
        provider: "claude",
        id: "haiku",
        label: "Haiku",
        aliases: ["haiku-latest"],
        thinkingOptions: [{ id: "low", label: "Low" }],
      },
      { provider: "claude", id: "plain", label: "Plain" },
    ],
  },
];

describe("resolveMetadataThinkingOptions", () => {
  it("returns the selected model's thinking options", () => {
    const options = resolveMetadataThinkingOptions(ENTRIES, {
      provider: "claude",
      model: "sonnet",
    });
    expect(options.map((option) => option.id)).toEqual(["low", "medium", "high"]);
  });

  it("resolves model aliases", () => {
    const options = resolveMetadataThinkingOptions(ENTRIES, {
      provider: "claude",
      model: "haiku-latest",
    });
    expect(options.map((option) => option.id)).toEqual(["low"]);
  });

  it("uses the provider default model when no model is set", () => {
    const options = resolveMetadataThinkingOptions(ENTRIES, { provider: "claude" });
    expect(options.map((option) => option.id)).toEqual(["low", "medium", "high"]);
  });

  it("returns nothing for unknown providers, models without options, or no selection", () => {
    expect(resolveMetadataThinkingOptions(ENTRIES, { provider: "codex", model: "x" })).toEqual([]);
    expect(resolveMetadataThinkingOptions(ENTRIES, { provider: "claude", model: "plain" })).toEqual(
      [],
    );
    expect(resolveMetadataThinkingOptions(undefined, { provider: "claude" })).toEqual([]);
    expect(resolveMetadataThinkingOptions(ENTRIES, null)).toEqual([]);
  });
});

describe("buildMetadataModelSelection", () => {
  it("keeps the thinking option when the new model offers it", () => {
    expect(
      buildMetadataModelSelection({
        entries: ENTRIES,
        provider: "claude",
        model: "haiku",
        previousThinkingOptionId: "low",
      }),
    ).toEqual({ provider: "claude", model: "haiku", thinkingOptionId: "low" });
  });

  it("falls back to the default when the new model does not offer it", () => {
    expect(
      buildMetadataModelSelection({
        entries: ENTRIES,
        provider: "claude",
        model: "haiku",
        previousThinkingOptionId: "medium",
      }),
    ).toEqual({ provider: "claude", model: "haiku" });
    expect(
      buildMetadataModelSelection({
        entries: ENTRIES,
        provider: "claude",
        model: "plain",
        previousThinkingOptionId: "low",
      }),
    ).toEqual({ provider: "claude", model: "plain" });
  });

  it("omits the model for the provider default", () => {
    expect(
      buildMetadataModelSelection({
        entries: ENTRIES,
        provider: "claude",
        model: "",
        previousThinkingOptionId: undefined,
      }),
    ).toEqual({ provider: "claude" });
  });
});
