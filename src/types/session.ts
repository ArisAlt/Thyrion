export type Protocol = 'SSH' | 'Serial' | 'Telnet' | 'Rlogin' | 'RAW';

export type SyncChannel = 'A' | 'B' | 'C' | 'D' | 'none';

export type SessionStatus = 'connecting' | 'preauth' | 'live' | 'disconnected';

export interface PuttySession {
  name: string;
  protocol: Protocol;
  hostname: string;
  port: number;
  username?: string;
  publicKeyFile?: string;
  host_name?: string;
  port_number?: number;
  user_name?: string;
  public_key_file?: string;
  log_file_name?: string;
  extra?: Record<string, string>;
  tags?: string[];
  folder?: string;
  lastConnected?: number;
}

export interface TerminalTab {
  id: string;
  title: string;
  sessionName: string;
  syncChannel: SyncChannel;
  status: SessionStatus;
  freeTypeMode: boolean;
  activeHighlighting: boolean;
  hostname: string;
  port: number;
  username?: string;
  protocol?: Protocol;
  vaultKey?: string;
  /** Locked read only (tab menu): typing, pastes and broadcasts refused. */
  locked?: boolean;
  /** Colour picked from the tab's menu (tabColors.ts id); overrides the
   *  saved session's colour. */
  color?: string;
  /** Brought back at startup without connecting (a serial line: see
   *  layoutPersistence.opensAtStartup); connects when the user asks. */
  deferConnect?: boolean;
  /** The user cancelled its connection: coming back to the tab doesn't
   *  connect again by itself; Reconnect does. */
  connectCancelled?: boolean;
  /** Brought back from the saved layout at startup, not opened by the user
   *  just now: it doesn't take the keyboard from a field being typed in. */
  restoredAtStartup?: boolean;
}

export interface TunnelEntry {
  id: string;
  type: 'Local' | 'Remote' | 'Dynamic';
  srcPort: number;
  destHost?: string;
  destPort?: number;
  active: boolean;
  sessionName: string;
  bytesTransferred?: number;
  /** PuTTY's listen address before the source port (`L127.0.0.1:8080=`). */
  listenAddress?: string;
  /** PuTTY's IPv4-only / IPv6-only prefix (`4L8080=`, `6D1080`). */
  family?: '4' | '6';
}

export interface SftpFileEntry {
  name: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  permissions: string;
  owner: string;
  group: string;
  modified: string;
}

export interface SftpTransferItem {
  id: string;
  filename: string;
  direction: 'upload' | 'download';
  size: number;
  transferred: number;
  status: 'queued' | 'transferring' | 'completed' | 'failed';
  error?: string;
}

export interface HostKeyEntry {
  keyType: string;
  port: number;
  hostname: string;
  fingerprint?: string;
  rawKey: string;
}

export interface PpkInfo {
  path: string;
  version: number;
  algorithm: string;
  isEncrypted: boolean;
  comment: string;
  fingerprintSha256: string;
}

export type SplitLayoutMode = 'single' | 'split-vertical' | 'split-horizontal' | 'grid-4' | 'terminal-sftp';

export interface SnippetItem {
  id: string;
  name: string;
  command: string;
  category: 'System' | 'Docker' | 'Logs' | 'Network' | 'Custom';
  description?: string;
}

export interface VaultEntry {
  id: string;
  username?: string;
  secret: string;
  enable_secret?: string;
  notes?: string;
  created_at: number;
  updated_at: number;
}

export interface VaultEntryMeta {
  id: string;
  username?: string;
  has_enable_secret?: boolean;
  /** False for an entry with only an enable password. */
  has_login_secret?: boolean;
  notes?: string;
  created_at: number;
  updated_at: number;
}

