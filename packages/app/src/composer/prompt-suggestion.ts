import { create } from "zustand";
import type { AgentStreamEventPayload } from "@getpaseo/protocol/messages";

/**
 * The provider's guess at the user's next prompt, per agent. Live only: it is never persisted,
 * and a reconnect may lose it. Any turn boundary clears it; the next suggestion arrives after
 * the turn that produced it ended.
 */
interface PromptSuggestionState {
  byKey: Map<string, string>;
}

export const usePromptSuggestionStore = create<PromptSuggestionState>(() => ({
  byKey: new Map(),
}));

function suggestionKey(serverId: string, agentId: string): string {
  return `${serverId}:${agentId}`;
}

function setPromptSuggestion(serverId: string, agentId: string, text: string | null): void {
  usePromptSuggestionStore.setState((state) => {
    const key = suggestionKey(serverId, agentId);
    if (text === null ? !state.byKey.has(key) : state.byKey.get(key) === text) return state;
    const byKey = new Map(state.byKey);
    if (text === null) byKey.delete(key);
    else byKey.set(key, text);
    return { byKey };
  });
}

/** Returns true when the event was a suggestion, which has nothing for the timeline. */
export function applyPromptSuggestionEvent(
  serverId: string,
  agentId: string,
  event: AgentStreamEventPayload,
): boolean {
  if (event.type === "prompt_suggestion") {
    setPromptSuggestion(serverId, agentId, event.text);
    return true;
  }
  if (
    event.type === "turn_started" ||
    event.type === "turn_completed" ||
    event.type === "turn_failed" ||
    event.type === "turn_canceled"
  ) {
    setPromptSuggestion(serverId, agentId, null);
  }
  return false;
}

export function dismissPromptSuggestion(serverId: string, agentId: string): void {
  setPromptSuggestion(serverId, agentId, null);
}

/** A disconnected host may miss the turn boundaries that would have cleared its suggestions. */
export function clearPromptSuggestionsForServer(serverId: string): void {
  usePromptSuggestionStore.setState((state) => {
    const prefix = `${serverId}:`;
    if (![...state.byKey.keys()].some((key) => key.startsWith(prefix))) return state;
    return { byKey: new Map([...state.byKey].filter(([key]) => !key.startsWith(prefix))) };
  });
}

export function usePromptSuggestion(serverId: string, agentId: string): string | null {
  return usePromptSuggestionStore(
    (state) => state.byKey.get(suggestionKey(serverId, agentId)) ?? null,
  );
}
