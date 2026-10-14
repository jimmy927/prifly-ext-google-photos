/**
 * A fake of prifly's `api` for this extension's tests: what it registers, logs, confirms and puts on
 * its status line is kept to look at, and the Helper is the one the test gives it.
 */

import type {
  ConfirmSpec,
  ExtensionApi,
  ExtensionHelperApi,
  ExtensionTool,
} from "@prifly/extension-api";

export type FakeApi = {
  api: ExtensionApi;
  tools: () => ExtensionTool[];
  /** Calls a registered tool the way a session would. */
  callTool: (name: string, args: Record<string, unknown>) => Promise<string>;
  logs: { event: string; fields: Record<string, unknown> | undefined }[];
  statuses: string[];
  confirms: ConfirmSpec[];
  /** What the next confirm cards answer. */
  confirmAnswer: { value: boolean };
};

export function fakeApi(
  options: {
    folder: string;
    scratchpad?: string | null;
    helper?: ExtensionHelperApi;
    confirm?: boolean;
    status?: boolean;
  } = { folder: process.cwd() },
): FakeApi {
  let tools: ExtensionTool[] = [];
  const fake: Omit<FakeApi, "api" | "tools" | "callTool"> = {
    logs: [],
    statuses: [],
    confirms: [],
    confirmAnswer: { value: true },
  };
  const features = ["helper", "tool-scratchpad"];
  if (options.confirm !== false) features.push("confirm");
  if (options.status !== false) features.push("status");
  const api: ExtensionApi = {
    features,
    ...(options.helper === undefined ? {} : { helper: options.helper }),
    tools: {
      register: (given) => {
        tools = given;
      },
    },
    show: () => {
      throw new Error("This plugin shows no chips.");
    },
    snoozeOptions: () => undefined,
    flag: () => {
      throw new Error("This plugin sets no launcher flag.");
    },
    notify: () => undefined,
    machines: { report: () => undefined },
    onAction: () => {
      throw new Error("This plugin has no actions.");
    },
    sessions: () => [],
    session: () => null,
    log: (event, fields) => void fake.logs.push({ event, fields }),
    folder: options.folder,
    paths: [],
    cloud: { sessions: async () => [], transcript: async () => [] },
    accounts: () => [],
    prompt: async () => ({ delivered: true }),
    start: async () => ({ started: false, reason: "A fake api starts no session." }),
    snooze: () => undefined,
    dialog: async () => null,
    openUrl: async () => {
      throw new Error("This plugin opens no URL.");
    },
    ...(options.confirm === false
      ? {}
      : {
          confirm: async (spec: ConfirmSpec) => {
            fake.confirms.push(spec);
            return fake.confirmAnswer.value;
          },
        }),
    ...(options.status === false
      ? {}
      : { status: (text: string) => void fake.statuses.push(text) }),
  };
  const scratch = options.scratchpad === undefined ? options.folder : options.scratchpad;
  const callTool: FakeApi["callTool"] = (name, args) => {
    const tool = tools.find((each) => each.name === name);
    if (tool === undefined) throw new Error(`No tool ${name} registered`);
    const ctx = {
      session: "fake-session",
      pick: async () => null,
      signal: new AbortController().signal,
      get scratchpad(): string {
        if (scratch === null) throw new Error("No scratchpad");
        return scratch;
      },
    };
    return tool.call(args, ctx);
  };
  return { api, tools: () => tools, callTool, ...fake };
}
