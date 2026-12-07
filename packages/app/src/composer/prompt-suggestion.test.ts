import { beforeEach, describe, expect, it } from "vitest";
import {
  applyPromptSuggestionEvent,
  clearPromptSuggestionsForServer,
  dismissPromptSuggestion,
  usePromptSuggestionStore,
} from "./prompt-suggestion";

function suggestionFor(agentId: string): string | undefined {
  return usePromptSuggestionStore.getState().byKey.get(`srv-1:${agentId}`);
}

describe("prompt suggestion store", () => {
  beforeEach(() => {
    usePromptSuggestionStore.setState({ byKey: new Map() });
  });

  it("keeps the latest suggestion per agent and keeps it off the timeline", () => {
    expect(
      applyPromptSuggestionEvent("srv-1", "agent-1", {
        type: "prompt_suggestion",
        provider: "claude",
        text: "fix both bugs",
      }),
    ).toBe(true);
    applyPromptSuggestionEvent("srv-1", "agent-2", {
      type: "prompt_suggestion",
      provider: "codex",
      text: "run the tests",
    });

    expect(suggestionFor("agent-1")).toBe("fix both bugs");
    expect(suggestionFor("agent-2")).toBe("run the tests");
  });

  it("clears when the agent starts a turn or another turn ends", () => {
    for (const event of [
      { type: "turn_started", provider: "claude" },
      { type: "turn_completed", provider: "claude" },
      { type: "turn_failed", provider: "claude", error: "boom" },
      { type: "turn_canceled", provider: "claude", reason: "interrupted" },
    ] as const) {
      applyPromptSuggestionEvent("srv-1", "agent-1", {
        type: "prompt_suggestion",
        provider: "claude",
        text: "fix both bugs",
      });
      expect(applyPromptSuggestionEvent("srv-1", "agent-1", event)).toBe(false);
      expect(suggestionFor("agent-1")).toBeUndefined();
    }
  });

  it("clears when the user sends or dismisses", () => {
    applyPromptSuggestionEvent("srv-1", "agent-1", {
      type: "prompt_suggestion",
      provider: "claude",
      text: "fix both bugs",
    });
    const before = usePromptSuggestionStore.getState();

    dismissPromptSuggestion("srv-1", "agent-2");
    expect(usePromptSuggestionStore.getState()).toBe(before);

    dismissPromptSuggestion("srv-1", "agent-1");
    expect(suggestionFor("agent-1")).toBeUndefined();
  });

  it("clears a disconnected host's suggestions, whose turn boundaries it may miss", () => {
    applyPromptSuggestionEvent("srv-1", "agent-1", {
      type: "prompt_suggestion",
      provider: "claude",
      text: "fix both bugs",
    });
    applyPromptSuggestionEvent("srv-2", "agent-1", {
      type: "prompt_suggestion",
      provider: "codex",
      text: "run the tests",
    });

    clearPromptSuggestionsForServer("srv-1");

    expect(suggestionFor("agent-1")).toBeUndefined();
    expect(usePromptSuggestionStore.getState().byKey.get("srv-2:agent-1")).toBe("run the tests");
  });
});
