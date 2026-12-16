import type { PuttySession } from '../types/session';

/**
 * The vault entry names that hold a session's password, best first: the
 * explicit link (PlinkyVaultKey), then "session:<name>", "<name>",
 * "user@host" and "host". Keep in step with vault_key_candidates in
 * src-tauri/src/vault.rs, which the backend uses to find a session's entry.
 */
export function vaultKeyCandidates(sessionName: string, explicit?: string, host?: string, user?: string): string[] {
  const keys: string[] = [];
  const push = (k: string) => { if (k && !keys.includes(k)) keys.push(k); };
  if (explicit) push(explicit);
  push(`session:${sessionName}`);
  push(sessionName);
  if (host) {
    if (user) push(`${user}@${host}`);
    push(host);
  }
  return keys;
}

/** The entry a saved session uses: its first candidate the vault holds. */
export function vaultEntryOf(session: PuttySession, existing: ReadonlySet<string>): string | undefined {
  const host = session.host_name || session.hostname;
  const user = session.user_name || session.username;
  return vaultKeyCandidates(session.name, session.extra?.PlinkyVaultKey, host, user).find(k => existing.has(k));
}

/** The saved sessions, other than `except`, that use vault entry `key`,
 *  through a link or one of the backend's fallback names. */
export function sessionsUsingVaultEntry(
  key: string,
  sessions: PuttySession[],
  existing: ReadonlySet<string>,
  except?: string,
): string[] {
  return sessions.filter(s => s.name !== except && vaultEntryOf(s, existing) === key).map(s => s.name);
}

/**
 * The entry the session editor writes a password to: the key in its Vault
 * Key ID field, or, for a session saved under a new name whose key is still
 * the old session's, "session:<new name>". `changes` is whether anything
 * would be written; a copy that changes nothing goes on sharing the entry.
 */
export function vaultKeyToWrite(s: {
  typedKey: string;
  sessionName: string;
  editing?: string;
  savedKey: string | null;
  changes: boolean;
}): string {
  const own = `session:${s.sessionName}`;
  const typed = s.typedKey.trim();
  if (!typed) return own;
  const renamed = s.editing !== undefined && s.editing !== s.sessionName;
  const isOldSessions = typed === s.savedKey || typed === `session:${s.editing}`;
  return renamed && isOldSessions && s.changes ? own : typed;
}
