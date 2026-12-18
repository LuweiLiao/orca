# Bot Groups (Local Workspace Chat)

A bot group is a shared room of multiple local bots on this computer (with an optional default responder or `@mention` routing).

| Job                                                                  | Command                                                                                                                                                    |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List local bot groups, their IDs, members, reply mode, and threads   | `ORCA bot group list [--json]`                                                                                                                             |
| Post a message to a bot group room from a local owner Workspace Chat | `ORCA bot group send --group <name\|id> [--thread <threadId>] (--text '<text>' \| --body-file <path\|->) [--json]`                                         |
| Read recent messages and member replies from a bot group room        | `ORCA bot group read --group <name\|id> [--thread <threadId>] [--limit <n>] [--before-sequence <seq>] [--json]`                                            |
| Inspect workspace chat access policy for a bot group                 | `ORCA bot group policy --group <name\|id> [--json]`                                                                                                        |
| Propose creating a new bot group via an owner approval card in chat  | `ORCA bot group create --offer --name '<name>' (--members 'BotA,BotB' \| --member BotA --member BotB) [--reply-mode <bot:<name>\|all\|mentions>] [--json]` |

## Rules and permissions

- `bot group send` and `bot group read` are restricted to **local owner Workspace Chats** (`git-worktree` or `folder` workspaces on this computer). Plain terminals, dispatched workers, bot chats, group member sessions, remote hosts, and teammate shares are refused.
- `bot group policy` without write flags inspects the current policy (workspace access is allowed by default unless the owner restricted or disabled it). Changing policy (`--allow`, `--deny`, `--allow-workspace`, `--clear-workspaces`) is reserved for the human owner's own local terminal or Orca UI; agents inside chats or workers are refused.
- `bot group create --offer` shows an approval card in the asking local Workspace Chat or Bot chat; nothing is created until the owner approves it in Orca.

## Waking the right members (`reply-mode` and `@mentions`)

Each group has a `reply-mode` shown by `ORCA bot group list`:

- `bot:<name>`: unaddressed posts wake only that default bot; put `@<member name>` in `--text` to address specific members, or `@everyone` to wake all members.
- `mentions`: only members explicitly `@<member name>`-mentioned (or `@everyone`) wake up; unaddressed posts wake no one.
- `all`: every member wakes up for unaddressed posts, unless specific members are `@`-mentioned.

Prefer passing `--group <id>` when two groups share a name, and use `--body-file <path>` for multi-line messages.
