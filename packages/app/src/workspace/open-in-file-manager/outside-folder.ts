import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useOptionalToast } from "@/contexts/toast-context";
import { useIsLocalDaemon } from "@/hooks/use-is-local-daemon";
import { useInstalledPlugin } from "@/plugins/registry";
import { pluginWorkspaceLayoutSource } from "@/plugins/workspace-layout";
import { openDesktopTarget, useDesktopOpenTargets } from "@/workspace/desktop-open-targets";

// Fork-only: the wangfh5/paseo-folder-explorer plugin browses folders outside the workspace in
// an Explorer tab. When the host runs it, folder links open there.
const FOLDER_EXPLORER_PLUGIN_ID = "folder-explorer";
const FOLDER_EXPLORER_PANEL_ID = "folders";

/**
 * Opens a folder outside the workspace: in the folder-explorer plugin's Explorer tab when the
 * host runs it, otherwise in the system file manager. The Files panel only lists the workspace,
 * so hosts with neither get a toast instead.
 */
export function useOpenOutsideWorkspaceFolder(
  serverId: string,
  workspaceId?: string | null,
): (folderPath: string) => void {
  const { t } = useTranslation();
  const toast = useOptionalToast();
  const isLocalExecution = useIsLocalDaemon(serverId);
  const { targets } = useDesktopOpenTargets({ isLocalExecution });
  const fileManagerTarget = targets.find((target) => target.kind === "file-manager");
  const folderExplorer = useInstalledPlugin(serverId, FOLDER_EXPLORER_PLUGIN_ID);

  return useCallback(
    (folderPath: string) => {
      if (folderExplorer && workspaceId) {
        try {
          const layout = pluginWorkspaceLayoutSource(folderExplorer).layout(workspaceId);
          layout.open(
            { panelId: FOLDER_EXPLORER_PANEL_ID, params: { path: folderPath } },
            { placement: { type: "explorer" } },
          );
          layout.explorer.show();
          return;
        } catch (error) {
          // Panel not registered (plugin stopped or too old) or workspace not loaded yet.
          console.warn("[open-outside-workspace-folder] folder-explorer unavailable", error);
        }
      }
      const showOutsideWorkspace = () =>
        toast?.show(t("common.errors.folderOutsideWorkspace", { path: folderPath }));
      if (!fileManagerTarget) {
        showOutsideWorkspace();
        return;
      }
      void openDesktopTarget({ editorId: fileManagerTarget.id, workspacePath: folderPath }).catch(
        (error: unknown) => {
          console.warn("[open-outside-workspace-folder] open failed", error);
          showOutsideWorkspace();
        },
      );
    },
    [fileManagerTarget, folderExplorer, t, toast, workspaceId],
  );
}
