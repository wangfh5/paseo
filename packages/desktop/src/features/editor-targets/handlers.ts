import { z } from "zod";

import {
  EDITOR_TARGETS,
  getEditorTarget,
  listAvailableEditorTargets,
  openEditorTarget,
  openInDefaultApp,
} from "./registry.js";
import { buildRemoteSshOpenUrl, supportsRemoteSsh } from "./remote.js";
import { createEditorTargetRuntime } from "./runtime.js";
import type { EditorTarget, EditorTargetRuntime } from "./target.js";

const EditorTargetListInputSchema = z.object({
  workspacePath: z.string().trim().min(1).optional(),
  /** List only editors that can open folders on an SSH host. */
  remote: z.boolean().optional(),
});

const EditorTargetLaunchInputSchema = z.object({
  editorId: z.string().trim().min(1),
  workspacePath: z.string().trim().min(1),
  filePath: z.string().trim().min(1).optional(),
  line: z.number().int().positive().optional(),
  column: z.number().int().positive().optional(),
  /** Open the paths on this SSH host (alias or user@host) instead of locally. */
  remoteSshHost: z.string().trim().min(1).optional(),
});

const DefaultAppInputSchema = z.object({
  path: z.string().trim().min(1),
});

export interface EditorTargetHandlers {
  listTargets(payload: unknown): Promise<unknown>;
  openTarget(payload: unknown): Promise<void>;
  openDefaultApp(payload: unknown): Promise<void>;
}

export function createEditorTargetHandlers(
  options: {
    runtime?: EditorTargetRuntime;
    targets?: readonly EditorTarget[];
    openUrl?: (url: string) => Promise<void>;
  } = {},
): EditorTargetHandlers {
  const runtime = options.runtime ?? createEditorTargetRuntime();
  const targets = options.targets ?? EDITOR_TARGETS;
  const openUrl = options.openUrl ??
    (async (url: string) => (await import("electron")).shell.openExternal(url));

  return {
    async listTargets(payload: unknown) {
      const { workspacePath, remote } = EditorTargetListInputSchema.parse(payload ?? {});
      if (remote) {
        const remoteTargets = targets.filter((target) => supportsRemoteSsh(target.id));
        return listAvailableEditorTargets(runtime, remoteTargets);
      }
      return listAvailableEditorTargets(runtime, targets, { workspacePath });
    },
    async openTarget(payload: unknown) {
      const { remoteSshHost, ...input } = EditorTargetLaunchInputSchema.parse(payload);
      if (!remoteSshHost) {
        await openEditorTarget(input, runtime, targets);
        return;
      }
      const target = getEditorTarget(input.editorId, targets);
      if (!(await target.isInstalled(runtime))) {
        const descriptor = await target.describe(runtime);
        throw new Error(`Editor target unavailable: ${descriptor.label}`);
      }
      await openUrl(buildRemoteSshOpenUrl({ ...input, host: remoteSshHost }));
    },
    async openDefaultApp(payload: unknown) {
      const { path } = DefaultAppInputSchema.parse(payload);
      await openInDefaultApp(path, runtime);
    },
  };
}
