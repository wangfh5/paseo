import { join } from "node:path";
import { PARENT_AGENT_ID_LABEL } from "@getpaseo/protocol/agent-labels";
import pino from "pino";
import { expect, onTestFinished, test, vi } from "vitest";

import { createTempDirSync, removeTempDirSync } from "../../test-utils/temp-dir.js";
import { createTestLogger } from "../../test-utils/test-logger.js";
import { createTestProjectConfigStore } from "../../test-utils/project-config-store.js";
import type { StructuredTextGenerationRequest } from "../session/checkout/git-metadata-generator.js";
import {
  createTestAgentClients,
  type TestAgentClientOptions,
} from "../test-utils/fake-agent-client.js";
import { AgentManager, type CreateAgentOptions } from "./agent-manager.js";
import type { AgentPromptInput, AgentSessionConfig } from "./agent-sdk-types.js";
import { TestAgentStorage } from "../test-utils/agent-storage.js";
import { ChatTitles } from "./chat-title.js";
import { resolveCreateAgentTitles } from "./create-agent-title.js";

const IMAGE_ONLY: AgentPromptInput = [{ type: "image", data: "aGk=", mimeType: "image/png" }];

interface PendingGeneration {
  prompt: string;
  resolve(title: string): void;
  reject(error: Error): void;
}

function createHarness(clientOptions: TestAgentClientOptions = {}) {
  const root = createTempDirSync("chat-title-test-");
  onTestFinished(() => removeTempDirSync(root));
  const storage = new TestAgentStorage(join(root, "agents"), createTestLogger());
  const manager = new AgentManager({
    clients: createTestAgentClients(clientOptions),
    registry: storage,
    logger: createTestLogger(),
  });
  const generations: PendingGeneration[] = [];
  const logger = pino({ level: "silent" });
  const warn = vi.spyOn(logger, "warn");
  const titles = new ChatTitles({
    agentManager: manager,
    agentStorage: storage,
    providerSnapshotManager: { listProviders: async () => [] },
    workspaceGitService: { resolveRepoRoot: async () => root },
    projectConfigStore: createTestProjectConfigStore(),
    readDaemonConfig: () => ({ metadataGeneration: { instructions: "Host-wide style" } }),
    logger,
    generation: {
      generate: <T>({ prompt, schema }: StructuredTextGenerationRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          generations.push({
            prompt,
            resolve: (title) => resolve(schema.parse({ title })),
            reject,
          });
        }),
    },
  });
  onTestFinished(titles.start());

  let messageCount = 0;
  return {
    generations,
    manager,
    titles,
    warn,
    titleOf: async (agentId: string) => (await storage.get(agentId))?.title ?? null,
    /** Creates a chat the way the app does and runs its first message to completion. */
    async openChat(
      prompt: AgentPromptInput,
      config: Partial<AgentSessionConfig> = {},
      options: Partial<CreateAgentOptions> = {},
    ): Promise<string> {
      const agent = await manager.createAgent(
        { provider: "codex", cwd: root, ...config },
        undefined,
        {
          workspaceId: "workspace",
          initialTitle: resolveCreateAgentTitles({
            configTitle: config.title,
            initialPrompt: typeof prompt === "string" ? prompt : null,
          }).provisionalTitle,
          ...options,
        },
      );
      await this.send(agent.id, prompt);
      return agent.id;
    },
    async send(agentId: string, prompt: AgentPromptInput): Promise<void> {
      messageCount += 1;
      await manager.runAgent(agentId, prompt, { clientMessageId: `message-${messageCount}` });
    },
    async nextGeneration(index = 0): Promise<PendingGeneration> {
      await vi.waitFor(() => expect(generations.length).toBeGreaterThan(index));
      return generations[index]!;
    },
    /** Lets a generation that should not happen reach the fake model. */
    async settle(): Promise<void> {
      await new Promise((resolve) => setTimeout(resolve, 50));
    },
  };
}

test("titles a chat once from its first message, over the first-line placeholder", async () => {
  const harness = createHarness();
  const agentId = await harness.openChat("Fix PR #42 login\nIt redirects twice");
  expect(await harness.titleOf(agentId)).toBe("Fix PR #42 login");

  const generation = await harness.nextGeneration();
  expect(generation.prompt).toContain("It redirects twice");
  expect(generation.prompt).toContain("Host-wide style");
  expect(generation.prompt).not.toContain("<recent-conversation>");
  generation.resolve("PR #42 double redirect");
  await vi.waitFor(async () =>
    expect(await harness.titleOf(agentId)).toBe("PR #42 double redirect"),
  );

  await harness.send(agentId, "Now do something else");
  await harness.settle();
  expect(harness.generations).toHaveLength(1);
});

test("generates in the background while the first turn is still running", async () => {
  const turn = Promise.withResolvers<void>();
  const harness = createHarness({ beforeTurnComplete: () => turn.promise });
  const chat = harness.openChat("Slow task");
  const generation = await harness.nextGeneration();
  const [agent] = harness.manager.listAgents();
  expect(agent?.lifecycle).toBe("running");
  generation.resolve("Titled early");
  await vi.waitFor(async () => expect(await harness.titleOf(agent!.id)).toBe("Titled early"));
  expect(harness.manager.getAgent(agent!.id)?.lifecycle).toBe("running");
  turn.resolve();
  await chat;
});

test("titles an image-only first message after the turn, using the reply", async () => {
  const harness = createHarness();
  const agentId = await harness.openChat(IMAGE_ONLY);
  expect(await harness.titleOf(agentId)).toBeNull();

  const generation = await harness.nextGeneration();
  expect(generation.prompt).toContain("(attachments only, no text)");
  const reply = await harness.manager.getLastAssistantMessage(agentId);
  expect(reply).toBeTruthy();
  expect(generation.prompt).toContain(reply!.trim());
  generation.resolve("Screenshot layout bug");
  await vi.waitFor(async () =>
    expect(await harness.titleOf(agentId)).toBe("Screenshot layout bug"),
  );
});

test.each([
  ["text", "Fix the login" as AgentPromptInput],
  ["image-only", IMAGE_ONLY],
])("keeps a rename made during generation (%s)", async (_name, prompt) => {
  const harness = createHarness();
  const agentId = await harness.openChat(prompt);
  const generation = await harness.nextGeneration();
  await harness.manager.updateAgentMetadata(agentId, { title: "My name" });
  generation.resolve("Generated");
  await harness.settle();
  expect(await harness.titleOf(agentId)).toBe("My name");
});

test("never generates for explicit titles, children, background or internal agents", async () => {
  const harness = createHarness();
  // An explicit title is kept even when it equals the message's first line.
  const explicit = await harness.openChat("Deploy", { title: "Deploy" });
  await harness.openChat("Task", {}, { labels: { [PARENT_AGENT_ID_LABEL]: "parent" } });
  await harness.openChat("Task", {}, { background: true });
  await harness.openChat("Task", { internal: true });
  await harness.openChat(IMAGE_ONLY, { title: "[Slack] question" });
  await harness.settle();
  expect(harness.generations).toHaveLength(0);
  expect(await harness.titleOf(explicit)).toBe("Deploy");
});

test("keeps the placeholder and logs when generation fails", async () => {
  const harness = createHarness();
  const agentId = await harness.openChat("Fix the login");
  (await harness.nextGeneration()).reject(new Error("no model"));
  await vi.waitFor(() =>
    expect(harness.warn).toHaveBeenCalledWith(
      expect.objectContaining({ agentId }),
      "Failed to generate chat title",
    ),
  );
  expect(await harness.titleOf(agentId)).toBe("Fix the login");
});

test("regenerate uses the first request and recent conversation and replaces any title", async () => {
  const harness = createHarness();
  const agentId = await harness.openChat("Fix the login", { title: "Chosen by the user" });
  await harness.send(agentId, "Also update the docs");

  const done = harness.titles.regenerate(agentId);
  const generation = await harness.nextGeneration();
  expect(generation.prompt).toContain("<first-request>\nFix the login\n</first-request>");
  expect(generation.prompt).toContain("[User] Also update the docs");
  generation.resolve("Login fix and docs");
  await done;
  expect(await harness.titleOf(agentId)).toBe("Login fix and docs");

  const failed = harness.titles.regenerate(agentId);
  (await harness.nextGeneration(1)).reject(new Error("no model"));
  await expect(failed).rejects.toThrow("no model");
  expect(await harness.titleOf(agentId)).toBe("Login fix and docs");
});
