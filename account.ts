/**
 * Which Google connection a pick uses, and the one-way trip to sign-in: a
 * connection without the picker scope is asked for it once, and a grant
 * Google ended ends the pick with one fixed text.
 */

import type {
  ExtensionApi,
  ExtensionConnection,
  ExtensionConnectionsApi,
} from "@prifly/extension-api";
import { type Fetcher, NeedsSignInError, PICKER_SCOPE } from "./picker";

export type Chosen =
  | { kind: "connection"; id: string; account: string }
  | { kind: "text"; text: string };

export const NO_CONNECTIONS =
  "This prifly cannot use connected accounts: update prifly to use Google Photos.";

export function signInAgainText(account: string): string {
  return `Google Photos needs you to sign in again: click Sign in again on ${account} in Vault → Connections.`;
}

const usable = (each: ExtensionConnection): boolean =>
  each.state === "ok" && each.scopes.includes(PICKER_SCOPE);

/** True when some Google connection holds the picker scope and works. */
export function hasPickerConnection(api: ExtensionApi): boolean {
  return (api.connections?.list("google") ?? []).some(usable);
}

/**
 * The connection to pick with: the one `wanted` names (an id or an
 * address), else the first that holds the picker scope. With none, asks the
 * reader to grant the scope on the first Google connection, or to connect an
 * account when there is none.
 */
export async function chooseConnection(api: ExtensionApi, wanted?: string): Promise<Chosen> {
  const connections = api.connections;
  if (connections === undefined) return { kind: "text", text: NO_CONNECTIONS };
  const all = connections.list("google");
  const candidates =
    wanted === undefined
      ? all
      : all.filter((each) => each.id === wanted || each.account === wanted);
  if (wanted !== undefined && candidates.length === 0) {
    const have = all.map((each) => each.account).join(", ") || "none connected";
    return { kind: "text", text: `No Google account "${wanted}" is connected (${have}).` };
  }
  const ready = candidates.find(usable);
  if (ready !== undefined) return { kind: "connection", id: ready.id, account: ready.account };
  return await grantScope(connections, candidates[0]);
}

async function grantScope(
  connections: ExtensionConnectionsApi,
  first: ExtensionConnection | undefined,
): Promise<Chosen> {
  const result =
    first === undefined
      ? await connections.signIn("google", [PICKER_SCOPE])
      : await connections.signIn("google", [PICKER_SCOPE], { connection: first.id });
  if (!result.ok) return { kind: "text", text: result.message };
  return { kind: "connection", id: result.connection, account: result.account };
}

/** `fetch` with a connection's token; a grant that ended throws `NeedsSignInError`. */
export function connectionFetcher(
  connections: ExtensionConnectionsApi,
  connection: string,
): Fetcher {
  return async (url, init) => {
    const answer = await connections.fetch(connection, url, init);
    if ("needsSignIn" in answer) throw new NeedsSignInError(answer.needsSignIn);
    return answer;
  };
}
