# Command reference

Run `teamscli --help` for the command list or `teamscli <command> --help` for a command's usage. Global options may appear before or after the command. Examples use fictional names and IDs; replace them with values from your own local store. Run mutating examples only against destinations you are authorized to use.

## Global options

| Option | Meaning |
|---|---|
| `--account NAME` | Select an account. Resolution order: this option, `TEAMSCLI_ACCOUNT`, the saved default, then `default`. |
| `--store DIR` | Use a local state root. Default: `TEAMSCLI_HOME`, then `~/.teamscli`. |
| `--json` | Write one JSON result or error envelope to stdout. See [agent integration](agents.md#json-output). |
| `--events` | Emit NDJSON events from `sync`. See the [event contract](events.md). Do not combine with `--json`. |
| `--read-only` | Refuse commands that change local or remote data, with exit code `4`. Read-only commands remain available. |
| `-h`, `--help` | Show help. |

Message lookups and search read the selected account's local database and work offline. `sync`, `history fetch`, authentication checks and sends contact the Teams service. By default each account's database is `~/.teamscli/accounts/<account>/messages.db`.

Every command can return `0` on success, `1` for an unexpected internal error and `2` for invalid usage or global options. Each command below lists other relevant outcomes. The full [exit-code table](#exit-codes) is defined in [`src/errors.ts`](../src/errors.ts).

## Accounts and authentication

### `accounts add`

- **Usage:** `teamscli accounts add <name>`
- **Options:** Account name is positional; no command-specific options.
- **Example:** `teamscli accounts add assistant`
- **Changes:** Yes. Creates a local account directory; blocked by `--read-only`.
- **Exit codes:** `0`, `1`, `2`, `4` when blocked by `--read-only`.

### `accounts list`

- **Usage:** `teamscli accounts list`
- **Options:** No command-specific options.
- **Example:** `teamscli --json accounts list`
- **Changes:** No. Reads local account and secret-store metadata.
- **Exit codes:** `0`, `1`, `2`.

### `accounts remove`

- **Usage:** `teamscli accounts remove <name> --yes`
- **Options:** `--yes` confirms removal.
- **Example:** `teamscli accounts remove demo-only --yes`
- **Changes:** Yes. Deletes that account's local database and saved secret; blocked by `--read-only`. Treat this as destructive.
- **Exit codes:** `0`, `1`, `2`, `4` when blocked by `--read-only`, `5` if the account does not exist.

### `accounts use`

- **Usage:** `teamscli accounts use <name>`
- **Options:** Account name is positional; no command-specific options.
- **Example:** `teamscli accounts use assistant`
- **Changes:** Yes. Changes the saved default account; blocked by `--read-only`.
- **Exit codes:** `0`, `1`, `2`, `4` when blocked by `--read-only`, `5` if the account does not exist.

### `auth`

- **Usage:** `teamscli auth`
- **Options:** No command-specific options. Use `--account NAME` to select the account.
- **Example:** `teamscli --account assistant auth`
- **Changes:** Yes. Completes device-code sign-in and saves the refresh token in the selected secret store; blocked by `--read-only`.
- **Exit codes:** `0`, `1`, `3`, `4`, `7`, `8`.

### `auth status`

- **Usage:** `teamscli auth status`
- **Options:** No command-specific options.
- **Example:** `teamscli --account assistant --read-only auth status`
- **Changes:** Normally checks the saved login and may save a rotated refresh token. With `--read-only`, rotation is not saved.
- **Exit codes:** `0`, `1`, `2`, `3`, `7`, `8`.

### `auth logout`

- **Usage:** `teamscli auth logout`
- **Options:** No command-specific options.
- **Example:** `teamscli --account assistant auth logout`
- **Changes:** Yes. Removes the saved login; local message data is kept. Blocked by `--read-only`.
- **Exit codes:** `0`, `1`, `2`, `4`.

### `doctor`

- **Usage:** `teamscli doctor`
- **Options:** No command-specific options.
- **Example:** `teamscli --account assistant --read-only --json doctor`
- **Changes:** Checks the local installation and probes login and Teams service access. It may save a rotated refresh token unless `--read-only` is set; read-only mode still performs remote checks and does not save token rotation.
- **Exit codes:** `0`, `1`, `2`, `3`, `5`, `7`, `8`.

## Local conversations and messages

### `chats list`

- **Usage:** `teamscli chats list [--type chat|group|meeting|channel|system] [--unread] [--limit N]`
- **Options:** `--type` filters by conversation kind; `--unread` keeps only conversations with unread messages; `--limit` caps the number of rows. System conversations are omitted unless requested. Each item carries `readUpTo` and `unreadCount` (see [Unread messages](#unread-messages)).
- **Example:** `teamscli chats list --unread`
- **Changes:** No. Reads local data and works offline.
- **Exit codes:** `0`, `1`, `2`, `5` if the local database does not exist yet.

### `teams list`

- **Usage:** `teamscli teams list`
- **Options:** No command-specific options.
- **Example:** `teamscli --json teams list`
- **Changes:** No. Reads locally stored teams.
- **Exit codes:** `0`, `1`, `2`, `5` if the local database does not exist yet.

### `channels list`

- **Usage:** `teamscli channels list [--team ID]`
- **Options:** `--team ID` filters by the locally stored team ID.
- **Example:** `teamscli channels list --team '19:example-team@thread.tacv2'`
- **Changes:** No. Reads locally stored channels.
- **Exit codes:** `0`, `1`, `2`, `5` if the local database does not exist yet.

### `messages list`

- **Usage:** `teamscli messages list (--chat ID | --unread [--chat ID]) [--limit 50] [--before ISO] [--after ISO]`
- **Options:** `--chat` is required unless `--unread` is given; `--unread` lists only unread messages, across all chats when `--chat` is omitted (human output then prefixes each line with the chat); `--limit` must be positive; `--before` and `--after` are ISO 8601 timestamps.
- **Example:** `teamscli sync && teamscli --read-only --json messages list --unread`
- **Changes:** No. Reads local messages and works offline.
- **Output:** a reply that quotes another message has `quote: { id, senderId, senderName, text }` in `--json`, and its `text` holds only the reply; human output shows the quote on the next line as `↪ Sender: preview`. Teams cuts long URLs in the preview; they are completed from the quoted message when it is stored locally. Replies synced before quotes were stored need `teamscli history fetch --chat ID`.
- **Links:** `text` keeps link targets: the full URL when Teams shortened the label (`https://example.com/au…`), `label (URL)` when the label is other text. Messages synced before this need `teamscli history fetch --chat ID`.
- **Emoji and GIFs:** `text` shows received emoji as the character (`😁`), custom emoji as `:name:` and Giphy GIFs as `[gif: title]`. Messages synced before this need `teamscli history fetch --chat ID`.
- **Exit codes:** `0`, `1`, `2` (also `--unread` with a channel), `5` if the local database does not exist yet.

### Unread messages

Teams reports, per conversation, the arrival time of the last message the user read (`readUpTo`). A message is unread when it was created after `readUpTo`, was not sent by the signed-in user, is not deleted, and is text, HTML or a card (calls, recordings and system events do not count). Only chats, group chats and meetings are covered; channels and conversations without `readUpTo` always have `unreadCount` 0. The state is the one of the last `sync`: run it first for fresh results. The CLI does not mark messages as read.

### `messages search`

- **Usage:** `teamscli messages search <query> [--chat ID] [--from X] [--after ISO] [--before ISO] [--limit 20]`
- **Options:** Optional filters restrict by chat, sender, time range and result count.
- **Example:** `teamscli --read-only --json messages search "Alice Example" --after 2026-01-01T00:00:00Z`
- **Changes:** No. Searches locally stored message text and works offline.
- **Exit codes:** `0`, `1`, `2`, `5` if the local database does not exist yet.

### `messages show`

- **Usage:** `teamscli messages show <id> --chat ID`
- **Options:** Message ID is positional; `--chat` is required because IDs are unique only within a conversation.
- **Example:** `teamscli messages show 1767261600000 --chat '19:example-chat@thread.v2'`
- **Changes:** No. Reads one locally stored message.
- **Exit codes:** `0`, `1`, `2`, `5` if the local database or message does not exist.

### `messages thread`

- **Usage:** `teamscli messages thread <rootId> --channel ID`
- **Options:** Root message ID is positional; `--channel` selects the locally stored channel.
- **Example:** `teamscli --json messages thread 1767261600000 --channel '19:example-channel@thread.tacv2'`
- **Changes:** No. Reads the locally stored channel root and replies.
- **Exit codes:** `0`, `1`, `2`, `5` if the local database does not exist yet.

### `history coverage`

- **Usage:** `teamscli history coverage [--chat ID]`
- **Options:** `--chat ID` limits the report to one conversation.
- **Example:** `teamscli history coverage --chat '19:example-chat@thread.v2'`
- **Changes:** No. Reads local coverage metadata and works offline.
- **Exit codes:** `0`, `1`, `2`, `5` if the local database does not exist yet.

### `store stats`

- **Usage:** `teamscli store stats`
- **Options:** No command-specific options.
- **Example:** `teamscli --json store stats`
- **Changes:** No. Reads local store counts and the selected database path.
- **Exit codes:** `0`, `1`, `2`, `5` if the local database does not exist yet.

## Sync and history

### `sync`

- **Usage:** `teamscli sync [--days N] [--follow] [--interval S]`
- **Options:** `--days` sets the initial recent-history window (default `90`); `--follow` polls continuously; `--interval` sets the poll interval in seconds (default `30`) and requires `--follow`.
- **Example:** `teamscli --account assistant --events sync --follow --interval 30`
- **Changes:** Yes. Reads Teams and writes conversations, messages, the call history, the calendar and sync checkpoints locally; blocked by `--read-only`. If Outlook refuses the calendar, sync warns on stderr (and as a non-fatal `sync.error`) and goes on. `--events` streams NDJSON; it cannot be combined with `--json`. If another sync or a `watch` pass is running for the account, it waits up to 15 seconds before giving up with exit code `2`.
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `7`, `8`.

### `watch`

- **Usage:** `teamscli watch (--contains TEXT | --chat ID | --from PERSON) (--once | --exec FILE | --events) [--since ISO] [--interval S]`
- **Options:** Filters combine: `--contains` matches the text ignoring case and accents (pick any name for your agent, such as `@my-bot`), `--chat` and `--from` take an id or a name. `--once` prints the matching messages and exits; `--exec` runs a program per message, with the message JSON on stdin; `--events` streams `message.new`. `--since` also delivers messages created after that time (default: now), to catch up after a restart. `--interval` is the poll interval in seconds (default `30`).
- **Example:** `teamscli --json watch --contains '@my-bot' --from 'Alice Example' --once`
- **Changes:** Yes. Syncs messages to the local store on every pass and never sends anything itself; blocked by `--read-only`. Your own messages are ignored. It can run next to another `sync`: while that one works, `watch` reads what it stores. It retries by itself after network failures and reports on stderr any chat it could not read. A wrong `--exec` path is refused at the start. When the program fails (non-zero exit), newer messages wait and it is retried on the next passes; after 3 failures, or if it cannot be started, `watch` exits with an error that names the message and the `--since` that continues from it, so no message is dropped silently. JavaScript files run with Node on every system; on Windows, any other program must be an `.exe`. See [waking an agent](agents.md#waking-an-agent-when-a-message-arrives).
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `5`, `6`, `7`, `8`.

### `history fetch`

- **Usage:** `teamscli history fetch --chat ID [--before ISO] [--pages N]`
- **Options:** `--chat` is required; `--before` sets the cutoff timestamp; `--pages` limits pages fetched.
- **Example:** `teamscli history fetch --chat '19:example-chat@thread.v2' --before 2026-01-01T00:00:00Z --pages 3`
- **Changes:** Yes. Fetches older messages from Teams and writes them to the local store; blocked by `--read-only`.
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `5`, `7`, `8`.

## Sending and changing messages

### `send text`

- **Usage:** `teamscli send text (--to TARGET | --chat ID | --channel ID) --message TEXT [--emote NAME=PATH] [--reply-to ID] [--quote ID]`
- **Options:** Choose exactly one destination. `--to` resolves a local chat or channel name; `--reply-to` is for channel threads; `--quote` is for chats.
- **Emotes and GIFs:** `:name:` in the text becomes your organization's custom emoji of that name; unknown names stay as text, with a warning on stderr. `--emote NAME=PATH` (repeatable, chats only) shows your own image where the text says `:NAME:`, without registering it in the organization: `--message 'Deploy done :cat:' --emote cat=./cat.gif`. Teams shows every emote at 20x20, so use square images; an SVG is converted to PNG with `rsvg-convert` (librsvg), which must be installed. `![text](URL)` with a Giphy page or `.gif` address shows the animated GIF. These work in `send text` only.
- **Example:** `teamscli send text --chat '19:example-chat@thread.v2' --quote 1767261600000 --message 'Thanks, Alice Example.'`
- **Changes:** Yes. Sends remotely and updates the local store if the message is found in the first page; if accepted but not found, the CLI reports its `clientMessageId` and leaves the store unchanged. Blocked by `--read-only`. New channel posts are not supported yet; channel sends must reply to an existing thread. Chat quotes are currently unverified by Teams.
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `5`, `6`, `7`, `8`. An ambiguous `--to` returns candidates in JSON error details.
- **Tip:** The text is markdown and arrives formatted, as if typed in Teams: `**bold**`, `*italic*`, `` `code` ``, links, `#` headings, `>` quotes, `-` and `1.` lists (nested by indentation), `|` tables and fenced code blocks with a language (shown with highlighting and a copy button). Anything else, including raw HTML, is sent as literal text. Prefer one structured message over several plain ones when reporting to people.

### `send file`

- **Usage:** `teamscli send file (--to TARGET | --chat ID) --file PATH [--message TEXT]`
- **Options:** Choose exactly one destination. Images (`png`, `jpg`, `jpeg`, `gif`, `webp`) are sent inline, like a pasted image, at their own pixel size, and GIFs stay animated. Teams centers images smaller than 180px in a 180px box; for an emote use `send text --emote`. Any other file is uploaded to the sender's OneDrive (the folder Teams uses for chat files) and attached. `--message` adds markdown text above it.
- **Example:** `teamscli send file --chat '19:example-chat@thread.v2' --file ./report.pdf --message 'Monthly report'`
- **Tip:** Teams opens PDF, Markdown and HTML attachments in its own viewer for whoever receives them, so a file can carry what a chat message cannot: a full report, long Markdown documentation, or an interactive HTML page (charts, a visual diff, a prototype) generated by an agent. Send the file with a one-line `--message` saying what it is.
- **Changes:** Yes. Uploads and sends remotely and updates the local store when the message is found in the first page; blocked by `--read-only`. Chat members in the same organization get read access to an attached file without an email; members from outside do not, and the CLI warns about them. Channels are not supported yet. Sending a file needs membership in at least one team (that is how the CLI finds the OneDrive).
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `5`, `6`, `7`, `8`.

### `send forward`

- **Usage:** `teamscli send forward <message-id>... --from-chat ID (--to TARGET | --chat ID) [--message TEXT]`
- **Options:** `--from-chat` names the chat or channel that holds the message; the messages need not be synced. Several ids are forwarded together as one message, in the given order, as when selecting several messages in Teams. Choose exactly one destination chat. `--message` adds a markdown comment above the forwarded message.
- **Example:** `teamscli send forward 1767261600000 1767261600050 --from-chat 'Example group' --to 'Alice Example' --message 'FYI'`
- **Changes:** Yes. Uses Teams' own forward: the message arrives as "Forwarded" with its original sender, time, content, files and inline images, exactly as when forwarded in Teams. Updates the local store when the message is found in the first page; blocked by `--read-only`. Destinations are chats, group chats and meetings; channels are not supported yet. An unknown message id fails with `remote` (Teams answers 403).
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `5`, `6`, `7`, `8`.

### `messages edit`

- **Usage:** `teamscli messages edit <id> --chat ID --message TEXT`
- **Options:** Message ID is positional; `--chat` and `--message` are required. Only a locally stored message sent by the signed-in account can be edited.
- **Example:** `teamscli messages edit 1767261600000 --chat '19:example-chat@thread.v2' --message 'Updated text'`
- **Changes:** Yes. Edits remotely and updates the local store; blocked by `--read-only`.
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `7`, `8`.

### `messages delete`

- **Usage:** `teamscli messages delete <id> --chat ID --yes`
- **Options:** Message ID is positional; `--chat` and the confirmation flag `--yes` are required. Only a locally stored message sent by the signed-in account can be deleted.
- **Example:** `teamscli messages delete 1767261600000 --chat '19:example-chat@thread.v2' --yes`
- **Changes:** Yes. Requests a remote soft-delete and updates the local store; blocked by `--read-only`.
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `7`, `8`.

### `messages react`

- **Usage:** `teamscli messages react <id> --chat ID [--emoji EMOJI] [--remove]`
- **Options:** Message ID is positional; `--chat` is required and must be a chat (channels are not validated). `--emoji` takes an emoji (`👍`, `❤️`, `🔥`) or a Teams reaction key (`heart`, `1f440_eyes`, `name;id` for an organization's custom emoji); default `like`. `--remove` removes your reaction.
- **Example:** `teamscli messages react 1767261600000 --chat '19:example-chat@thread.v2' --emoji ❤️`
- **Changes:** Yes. Reacts remotely and updates the local store; blocked by `--read-only`.
- **Output:** messages carry `reactions: [{ key, emoji, users: [{ id, name, reactedAt }] }]` in `--json`; `emoji` is null for custom emoji. Human lines end with `❤️ 2  :parrot: 1`. Messages synced before reactions were stored need `teamscli history fetch --chat ID`.
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `5`, `7`, `8`.

### `files download`

- **Usage:** `teamscli files download <id> --chat ID [--out DIR]`
- **Options:** Message ID is positional; `--chat` is required. Saves every inline image (`image-N.<ext>`) and attached file (its own name) of a locally stored message into `--out`, or `media/<message id>` in the account directory. Messages synced before attachments were stored need `teamscli history fetch --chat ID` first.
- **Example:** `teamscli files download 1767261600000 --chat '19:example-chat@thread.v2' --out ./downloads`
- **Changes:** Yes. Writes files locally (mode 0600) and never overwrites an existing one; blocked by `--read-only`. Only `sync` and `messages list` never download: they show `[image]` and `[file: name]` placeholders.
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `5`, `6`, `7`, `8`. Files on another organization's SharePoint or without access fail with `7`.

## Calendar

The Outlook calendar the Teams Calendar app shows. `sync` stores the events from 30 days before to 90 days after it runs (`sync --follow` reads them again every five minutes); attendees, description and join link are not stored, so `calendar show` is always online. Times in `--json` are UTC; human output uses the local timezone.

### `calendar list`

- **Usage:** `teamscli calendar list [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--live]`
- **Options:** Local days, `--to` inclusive. Default: Monday to Sunday of the current week; `--from` alone covers seven days. `--live` reads from Outlook now instead of the local store, for any date.
- **Example:** `teamscli --json calendar list --from 2026-11-23 --to 2026-11-27`
- **Output:** `{ id, subject, startAt, endAt, isAllDay, organizer: { name, email }, myResponse, isOrganizer, isOnlineMeeting, isRecurring, isCancelled, location, chatId }`. `myResponse` is `accepted`, `tentative`, `declined`, `none` or `organizer`. For all-day events `startAt` and `endAt` are dates at midnight UTC (`endAt` is the day after the last one); do not convert them to local time. `chatId` is the meeting chat, usable with `messages list` and `send text` once synced.
- **Changes:** No. Without `--live` it works offline and signed out, with the state of the last `sync`.
- **Exit codes:** `0`, `1`, `2`, `5` if the calendar is not synced yet or the days are outside the stored window; with `--live`, `0`, `1`, `2`, `3`, `7`, `8`.

### `calendar show`

- **Usage:** `teamscli calendar show <id>`
- **Options:** Event id from `calendar list`.
- **Output:** the `calendar list` fields plus `joinUrl`, `attendees: [{ name, email, type: required|optional, response }]` and `description` (invitation text without the Teams join block).
- **Changes:** No.
- **Exit codes:** `0`, `1`, `2`, `3`, `5`, `7`, `8`.

### `calendar rsvp`

- **Usage:** `teamscli calendar rsvp <id> accept|tentative|decline [--message TEXT] [--no-notify]`
- **Options:** `--message` goes to the organizer with the answer. `--no-notify` changes your answer without emailing the organizer.
- **Example:** `teamscli calendar rsvp "$ID" tentative --message 'Joining late'`
- **Output:** the event as in `calendar show`.
- **Changes:** Yes, remote, and the stored event if there is a local store; blocked by `--read-only`.
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `5`, `7`, `8`.

### `calendar meet-now`

- **Usage:** `teamscli calendar meet-now [--subject TEXT]`
- **Output:** `{ subject, joinUrl, shortJoinUrl, chatId }`. Creates the meeting and its link only; it does not join a call or add a calendar event.
- **Changes:** Yes, remote; blocked by `--read-only`.
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `7`, `8`.

### `calendar create`

- **Usage:** `teamscli calendar create --subject TEXT --start TIME [--end TIME | --duration MIN] [--attendee EMAIL]... [--optional EMAIL]... [--description TEXT] [--no-teams]`
- **Options:** `TIME` is local (`2026-11-26T10:00`) or ISO 8601 with an offset; a bare date is refused. `--duration` defaults to 30 minutes. Repeat `--attendee` and `--optional` for more people. `--no-teams` creates the event without a Teams meeting.
- **Example:** `teamscli calendar create --subject 'Planning' --start 2026-11-26T10:00 --duration 45 --attendee bob@example.com`
- **Output:** the new event as in `calendar show`.
- **Changes:** Yes, remote: **invitations are emailed to every attendee**. Also adds the event to the local store if there is one; blocked by `--read-only`.
- **Exit codes:** `0`, `1`, `2`, `3`, `4`, `7`, `8`.

## Calls

### `calls list`

- **Usage:** `teamscli calls list [--limit 50] [--direction incoming|outgoing] [--state STATE] [--voicemail]`
- **Options:** `--state` matches Teams' `callState` verbatim (seen: `accepted`, `missed`, `declined`). `--voicemail` keeps calls that went to the callee's voicemail.
- **Example:** `teamscli --json calls list --state missed`
- **Output:** newest first, `{ id, callId, startAt, connectAt, endAt, durationSeconds, direction, state, isGroup, isVoicemail, originator: { id, name }, target: { id, name }, participants: [{ id, name }], chatId }`. `durationSeconds` is connected time, truncated like the Teams History list; null when the call never connected. Teams names only the caller; other names come from the rest of the store. `target.id` is null for group calls you started.
- **Changes:** No. Reads the call history stored by the last `sync`; works offline and signed out.
- **Exit codes:** `0`, `1`, `2`, `5` if the call history is not synced yet.

## Exit codes

These codes are defined in [`src/errors.ts`](../src/errors.ts) and are part of the CLI contract:

| Code | Name | Meaning |
|---:|---|---|
| `0` | — | Command succeeded. |
| `1` | `internal` | Unexpected error. Set `TEAMSCLI_DEBUG=1` to print a stack trace to stderr. |
| `2` | `usage` | Invalid command, option or argument. |
| `3` | `auth_required` | Sign-in is missing or must be renewed; run `teamscli auth`. |
| `4` | `read_only` | A data-changing command was refused by `--read-only`. |
| `5` | `not_found` | The requested local resource was not found. |
| `6` | `ambiguous` | A name matches multiple local targets; choose an ID. |
| `7` | `remote` | A remote service request failed. |
| `8` | `rate_limited` | The remote service rate-limited the request. |
