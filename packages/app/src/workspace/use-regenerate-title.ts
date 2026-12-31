import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/contexts/toast-context";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

/**
 * Asks the host for a new chat title, reporting by toast. Undefined when the host cannot generate
 * titles, which hides the menu item.
 */
export function useRegenerateTitle(
  serverId: string,
): ((agentId: string) => Promise<void>) | undefined {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const isSupported = useHostFeature(serverId, "chatTitleGeneration");

  const regenerate = useCallback(
    async (agentId: string) => {
      if (!client || !isConnected) {
        toast.error(t("workspace.terminal.hostDisconnected"));
        return;
      }

      toast.show(t("workspace.tabs.toasts.regeneratingTitle"), { durationMs: null });
      try {
        await client.regenerateAgentTitle(agentId);
        toast.show(t("workspace.tabs.toasts.regeneratedTitle"), { variant: "success" });
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : t("workspace.tabs.toasts.failedToRegenerateTitle"),
        );
      }
    },
    [client, isConnected, toast, t],
  );
  return isSupported ? regenerate : undefined;
}
