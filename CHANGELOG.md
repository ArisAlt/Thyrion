# Changes

What changed in each Thyrion release, newest first. Each version's section
is also the notes on its page under
[Releases](https://github.com/ArisAlt/Thyrion/releases).

## v0.2.24

**Fixed**

- **On Linux, Thyrion uses the same PuTTY folder as PuTTY.** PuTTY keeps
  its sessions and host keys in `~/.config/putty` whenever that folder
  exists, and in `~/.putty` only otherwise. Thyrion looked in
  `~/.config/putty` only when `XDG_CONFIG_HOME` was set, so with such a
  PuTTY it showed none of its sessions or host keys, and saved where PuTTY
  doesn't look.
- **Keys follow the session's PuTTY keyboard settings.** Backspace set to
  Control-H, rxvt Home and End, and the Linux, Xterm R6, VT400, VT100+ and
  SCO function key modes were ignored: every session sent PuTTY's default
  keys. Shift+Backspace now sends the other Backspace, as in PuTTY.
- **SFTP keeps spaces at the start or end of a file name.** A file called
  `backup ` was listed as `backup`, and Download or Delete then asked for
  a file that isn't there.

## v0.2.23

**Fixed**

- **"Send password" offers the enable password after `enable 15`.** An
  enable with a privilege level (`enable 15`, `en 15`), or Huawei's `super`,
  was taken for a login prompt, and the chip sent the login password to it.
- **The broadcast bar ends each line with Enter, as PuTTY does.** It sent a
  line feed instead: a pasted script went out with two Enters a line on some
  devices, and a telnet session's "Return key sends Telnet New Line" setting
  wasn't followed.
- **Quick Connect opens a saved session whose name you type in full.** Typed
  and Enter, without picking it from the list, it was dialled by SSH as a
  host of that name.

## v0.2.22

**Fixed**

- **Saving a session under a new name no longer changes the old session's
  password.** The copy kept the old session's vault entry, so a new password
  typed for it was written over the old one. The copy now gets an entry of
  its own. Changing a password that several sessions share, or replacing an
  entry that already has the new name, asks first.
- **The vault's Add form can't overwrite an entry.** A name the vault already
  has is refused; it replaced that entry's login, enable password and notes.
- **The broadcast bar counts every session it sends to.** SSH tabs you hadn't
  opened yet weren't counted, so it could say 1 session, skip the second
  Enter, and send to all of them. Locked tabs, which take no input, are no
  longer counted.
- **SFTP: a transfer that finishes after you switch servers no longer shows
  the old server's folder in the new one's pane**, where the next Delete used
  the wrong path.
- **"Connect all" connects all of them.** Only the last session connected;
  the others waited until you clicked their tabs. Tabs restored at startup
  no longer show as connected before they are.
- **Serial: Reconnect no longer fails with "port in use"** because
  Thyrion's own previous connection was still closing.
- **Quick Connect:**
  - A saved session picked from the list opens as it is saved. A telnet or
    serial session was dialled by SSH, without its key or jump host.
  - `user@domain@host` uses the last `@`, as PuTTY does.
- **Automatic console login works when you type the username yourself.** The
  device's echo of it was taken for a command, so the password wasn't sent.
- **Esc answers a host key question only in its own pane.** With the
  terminals split, Esc in one pane abandoned the connection in another.
- **Cancel stops a connection that is still starting.** It could connect
  anyway, behind "Connection cancelled".
- **Tabs you aren't looking at keep up:**
  - One that drops reconnects by itself, if its session asks for that.
    A log on screen that says `FATAL ERROR:` no longer makes a session you
    leave with `exit` reconnect.
  - It takes its session's new serial settings or protocol when you save.
  - Coming back to a tab shows its running script, with Stop, and no longer
    a "Pasting…" bar for a paste that has ended.
- **Two sessions that start in the same second no longer share one automatic
  log file.** A connection that fails to start no longer leaves an empty one.
- **SFTP uses a session's new settings at once.** After a change to its key,
  proxy or jump host it kept the old connection.
- **Telnet: PuTTY's "Return key sends Telnet New Line" setting is followed**,
  and so is "Local line editing" for what Enter sends.
- **Snippets of several lines go like a paste:** through the paste window,
  and line by line where the session's pastes are. Sent all at once, a
  console dropped lines. Every snippet now ends its lines with Enter instead
  of a bare line feed.

## v0.2.21

**Fixed**

- **SFTP no longer offers your saved password to a jump host.** v0.2.18
  stopped this for sessions that go through PuTTY's SSH jump host, but the
  session list's "Open SFTP" and the SFTP pane skipped that check, so the
  vault password of the final server was offered to the jump host too.
- **A "Send password" chip no longer stays up after the prompt has gone.**
  When you typed a console's password by hand, or an enable failed with
  "% Access denied", the chip stayed on screen at `Router>`. Clicking it
  typed the password at the prompt, visibly and into the device's history,
  without the usual "type it anyway?" question. It also goes when another
  login prompt replaces the password prompt, such as `login as:`.
- **A command you bring back with the Up arrow counts as a command.** On a
  console with automatic login, running `ssh` again with Up and Enter let the
  console's saved password answer that ssh's password prompt.
- **Stop ends a script's typing at once.** Commands the script had already
  printed were still typed into the session after Stop and its Ctrl+C.
- **The vault can't be replaced by a new empty one.** Creating a vault where
  one exists is refused, so a stale "create" dialog or a double click can't
  wipe your saved passwords. A change that can't be saved (a full disk, a
  file locked by antivirus) is no longer kept in memory as if it had been.
- **Saving a session on Linux no longer overwrites another session.** The
  backup of the previous settings went to `<name>.bak`, which is also where a
  session named "<name>.bak" lives, and such a session was missing from the
  list. Backups now go to a hidden `.thyrion-backups` folder in PuTTY's
  sessions folder. The first save moves the old `.bak` copies there too, and
  every session is listed, whatever its name.
- **Tunnels:**
  - Switching a tunnel off keeps it, ready to switch on again. It used to
    be deleted.
  - PuTTY's listen address (`127.0.0.1:8080`), its IPv4/IPv6-only forms and
    IPv6 destinations survive a save.
  - Saving tunnels no longer brings back old session settings, and
    switching tabs with the Tunnels screen open no longer copies one
    session's tunnels into another.
- **Cancelling a connection stays cancelled.** Switching to another tab and
  back started the connection again on its own.
- **Reset Layout keeps your tabs.** It went back to one pane, but it also
  closed every tab except the first, live sessions included.
- **SFTP starts in the right folder when you switch servers.** It kept the
  previous server's folder.
- **Esc closes the find bar.**
- **Host-key and password dialogs keep showing after a burst of prompts.**
  Before, they could stop until Thyrion was restarted.
- **PuTTY log file names use your local time**, as PuTTY does: `&Y&M&D` and
  `&T` were in UTC.
- **The cursor style is remembered**, and it starts as a block, as in PuTTY.
- **serde is updated**: the version Thyrion used was withdrawn from
  crates.io.

## v0.2.20

**New**

- **The Sessions list folds away, like SecureCRT's Session Manager.** The
  pin in its header (or Ctrl+Shift+S) folds it to a thin "Sessions" strip at
  the left edge, and the terminals take the full width. Click the strip, or
  rest the pointer on it, and the list opens over the terminals; click
  anywhere else, press Escape or open a session and it folds away again. The
  pin brings it back beside the terminals for good. Thyrion remembers which
  way you left it, and Ctrl+Shift+O still finds a session with the list
  folded.

**Fixed**

- **A serial session's new speed or COM port takes effect in its open
  tab.** Saving changed the saved session, but a tab already connected went
  on at the old speed on the old port until it was reconnected, so Save
  looked like it hadn't worked. Now, as with PuTTY's Change Settings, a new
  speed, data bits, parity, stop bits or flow control applies to the open
  line at once. A new COM port reconnects the tab to it.
- **An open tab shows where its session now points.** After a session was
  changed, its tab header and status bar kept the old host or COM port. A
  serial tab no longer shows PuTTY's unused port 22 after its line (it read
  "COM3:22").
- **Libraries with published security fixes are updated** (cookie,
  serde_json and url).

## v0.2.19

**Fixed**

- **Hints in text boxes are readable on the light themes.** About half the
  boxes (passwords, the jump host, the vault's form, the SFTP filter,
  terminal search) showed their hint in a fixed grey that no theme changed:
  barely visible on Classic Light and Classic Grey. They follow the theme
  now.
- **Status colours are readable everywhere on the light themes.** Blue,
  green, red and amber text fell just short on the grey panels and window
  background; it was checked against the white surface only.
- **Black text shows in the terminal on the light themes.** With "Match
  interface", black was the same white as the background. Blue and yellow
  text there were a little faint too.
- **The snippet editor behaves like the other windows.** Escape closes it,
  and Ctrl+Tab or Ctrl+Shift+W no longer act on the tabs behind it while you
  type. The same goes for the snippet's values window and the two log
  windows.
- **The vault says "1 item"**, not "1 items".
- **The pane's tab chooser in split view shows keyboard focus**, and screen
  readers no longer read the status bar's separators.

## v0.2.18

**Fixed**

- **A busy or stuck session no longer freezes every other tab.** Typing or
  pasting into an SSH or local-shell tab could stall all tabs at once when
  that session stopped reading its input (a big paste into a busy program,
  a slow network). Each session now takes its input on its own.
- **Ctrl+F and Ctrl+Up/Down act in the terminal you're in.** Search opened
  in every split pane and every hidden tab at once, and the prompt jumps
  moved them all.
- **Serial sessions save at 115200 baud and faster.** The speed also went
  into the session's network port, which can't hold it, so the save was
  refused.
- **A session that couldn't be saved says so.** The settings window closed
  as if it had worked; now it stays open and shows why.
- **Saving or moving a session keeps your open tabs as they are.** It
  reloaded the tabs saved at startup over them, and a locked tab lost its
  unlock button.
- **Text on screen can't end a session.** A log or file shown in a live
  session with "FATAL ERROR:" in it marked the tab disconnected, and with
  automatic reconnect on, Thyrion closed the connection and opened another.
- **Automatic reconnect keeps trying.** It stopped after the first retry
  that failed; it now makes every retry it's set to.
- **SFTP downloads leave your files alone.** A file already named like the
  download's temporary file was overwritten, or deleted when the download
  failed; and a file with a very long name couldn't be downloaded.

**Security**

- **A console's password goes only to that console.** With "log in
  automatically" on, the password could reach a host you had started from
  the console (an `ssh`): after switching away from the tab and back, or
  after pasting the commands that started it. Thyrion now answers only
  what the console itself asks, for the whole connection.
- **No password goes through a jump host from the file browser.** For a
  session through an SSH jump host, the file browser could offer the final
  host's password to the jump host; it now sends none there (log in to such
  a host with a key to browse its files).
- **Copying a vault password doesn't show it.** Copy put the password on
  screen as well, and it stayed there after the clipboard was cleared.

- **A content security policy for the app's window.** Only Thyrion's own
  code runs in it: a script from anywhere else is refused.
- **No way to read a password in plain text from the window.** An unused
  call that returned any saved password is gone.
- **Run Script runs only the file you pick** in its dialog.

**For maintainers**

- A [release checklist](docs/RELEASE-CHECKLIST.md) for what only real
  devices show: serial over FTDI and Cisco's USB console, the GPU renderer,
  telnet and SSH on Windows.
- [ARCHITECTURE.md](docs/ARCHITECTURE.md): how Thyrion is built, where a
  password may go, and the known design debt with what to change next.
- CI runs the page's unit tests on every pull request.

## v0.2.17

**Fixed**

- **Changing a saved session's settings works with the vault locked.**
  Changing the COM port of a serial session (or the host of an SSH session,
  or any other setting) whose login is kept in the vault asked for the
  master password, saying the password would be written to the vault,
  though no password had been touched. Cancelling it saved nothing, with
  nothing said, so Save Changes seemed to do nothing. Now the change is
  saved straight away and the session keeps its login. The vault is asked
  for only when a password is typed or removed, or the session is pointed at
  a different vault entry. ([#23](https://github.com/ArisAlt/Thyrion/pull/23))
