# Installing Platypus

Platypus runs straight from source: clone the repository and launch it. There are no installers and no prebuilt binaries to sign. The desktop window is [Electron](https://www.electronjs.org), which npm downloads, ready-made for your system, on first launch.

*Versione italiana: [INSTALLAZIONE.md](INSTALLAZIONE.md).*

## Requirements

| | |
|---|---|
| **Node.js** | 22.13 or newer (LTS recommended). It is the first version with the built-in SQLite the engine uses, so it is needed in every mode: window, browser mode and the Tauri shell. With an older one Platypus does not start and prints the command to update (`winget install OpenJS.NodeJS.LTS`, `brew install node` or `nvm install --lts`). |
| **Git** | to clone and update. |
| **Claude Code** | what the office watches: terminal, VS Code/JetBrains, desktop app. |
| **Disk** | about 300 MB in `node_modules` (Electron). |
| **Systems** | Windows 10/11 (x64, arm64), macOS 12+ (Intel and Apple Silicon), Linux x64/arm64 with a graphical desktop. |

## Windows

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
# reopen the terminal, then:
git clone https://github.com/m4xl4b/platypus.git $HOME\platypus
cd $HOME\platypus
```

Double-click **`start.cmd`** (or run `npm start`). `npm run shortcut` adds a Desktop icon. The app creates its own Start menu entry on first launch, which Windows also needs to show notifications.

## macOS

```sh
brew install node git
git clone https://github.com/m4xl4b/platypus.git ~/platypus
cd ~/platypus
```

Double-click **`start.command`** in Finder (or run `./start.sh`). `npm run shortcut` creates **Platypus.app** in `~/Applications`. When running from source, the Dock and notifications may show "Electron": that's the runtime, and it's expected.

## Linux

```sh
# Node.js via nvm (distribution packages are often too old)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
nvm install --lts
git clone https://github.com/m4xl4b/platypus.git ~/platypus
cd ~/platypus
./start.sh
```

`npm run shortcut` adds Platypus to the applications menu. If Electron's libraries are missing (Debian/Ubuntu):

```sh
sudo apt install libgtk-3-0 libnss3 libasound2t64 libgbm1 libxss1 libnotify4
```

### Wayland

On a Wayland session (GNOME, KDE Plasma, Hyprland, Sway…) the window runs as a **native Wayland** app: sharp at any scaling, with the right icon in the taskbar. Wayland does not let apps stay above other windows or choose their own position, so:

| Feature | Native Wayland | XWayland compatibility |
|---|---|---|
| Always on top (`PIN`, mini mode) | not available | yes |
| Remembered position, mini strip in the corner | the compositor places the window | yes |
| Remembered size | yes | yes |
| "GO TO WINDOW" | KDE Plasma, Hyprland, Sway (GNOME: no) | KDE Plasma, Hyprland, Sway (GNOME: X11 windows with `xdotool`/`wmctrl`) |

To get always-on-top back, press `PIN` (Platypus offers to restart) or tick *XWayland compatibility* in the tray icon menu. The choice is remembered; to force it for one launch: `PLATYPUS_X11=1 ./start.sh` (or `PLATYPUS_X11=0` for native Wayland).

## First launch

The launcher (`scripts/launch.js`, used by `start.cmd`, `start.command` and `start.sh`) does four things:

1. Checks Node.js.
2. Runs `npm ci`, but only the first time or after an update changes dependencies. Electron is the only dependency.
3. Opens the window and gives you back the terminal.
4. Falls back to the browser if the window can't start.

`npm run start:demo` opens with the demo on.

## Connecting Claude Code

```sh
npm run hooks:install     # or: tray menu → Connect to Claude Code
npm run hooks:uninstall
```

The hooks are `curl` commands to `https://127.0.0.1:47800`, added to `~/.claude/settings.json`. Each command checks that the listener is your own Platypus before it sends anything (`--pinnedpubkey`, the fingerprint of a key kept in the Platypus data folder) and reads a hook key from a file in that folder; if another program holds the port, `curl` stops and Claude Code goes on as usual. Hooks installed by an earlier version are rewritten once, the next time the office starts; Claude Code sessions already open keep the old ones until you reopen them, and until then the office follows them from the transcripts only. Your settings stay intact, and a backup is saved in `settings.json.platypus-backup`. Without hooks the office still works from the transcripts, with a few seconds of delay and without answering permissions from the balloons.

### Feedback to the agents

These are other hooks, installed and removed on their own: they let Platypus add a short message to what an agent reads after a tool, at the start of a session or at the end of a turn.

```sh
npm run hooks:install -- --feedback      # or: OPT → Feedback to the agents → INSTALL THE FEEDBACK HOOKS…
npm run hooks:status -- --feedback
npm run hooks:uninstall -- --feedback
```

- They are `curl` commands like the other hooks (from 2.18; before they were `http` hooks), to `https://127.0.0.1:47800/platypus-hook/feedback`, on `SessionStart`, `PreToolUse` (from 2.14, for the fear; also MCP tools), `PostToolUse`, `PostToolUseFailure`, `Stop` and `SubagentStop`, with a 3-second timeout. If you installed them with 2.13, OPT says they are from an earlier version: remove them and install them again, or the fear never reaches the agent.
- Installing them changes nothing by itself: every feature in OPT → *Feedback to the agents* starts *off*. *Shadow* records what Platypus would have said without saying it; *on* says it. In this version three features stop at shadow. The three that can be turned on also have *experiment*: each session is assigned at random, half and half, to *on* or *shadow*, and the Book's FEEDBACK tab compares the two groups (with a 95% interval, and "not enough data" while there are fewer than 10 cases per group).
- If Platypus is closed, or takes more than 300 ms to answer, Claude Code goes on as usual. Platypus never answers for you on a permission and never changes a tool's input or output.
- To keep a project out of it: in its Book tick *Don't talk to this project's agents*.

Every message, sent or in shadow, goes to the history database, `~/.platypus/platypus.db`, under the project's key (the same as the Workshop book), with what was said, to which agent, and what the agent did next. The text is passed through the secret filter before it is kept, and messages older than 365 days are deleted. Nothing leaves your computer. The Book's FEEDBACK tab shows the same log; to delete it, use *Forget this project* (see *The history* below).

### Fear

From 2.14 Platypus notices the actions that are hard to undo (`git reset --hard`, a force push to `main`, `rm -rf` outside the project, `DROP TABLE`, `terraform apply`, an MCP tool that sends or deletes…) and whether the agent was prudent before them. **Platypus is not a protection**: it recognises known patterns and can miss what it does not know.

- **In the office** (OPT → *FEAR AND SCARS*, on by default): it only observes. Without hooks it works from the transcripts, a few seconds late.
- **To the agent** (OPT → *Feedback to the agents* → *Fear*, **shadow** by default): after a risky action without prudence, one line of context ("the command you just ran is irreversible… check what it changed and tell the user; before the next risky action, make a commit or a copy"). It needs the feedback hooks with `PreToolUse`. Claude Code hands this context to the agent together with the action's result, so it cannot stop the action: it can only change what the agent does next. Platypus adds context, it never decides. Shadow records what it would have said, so the Book's FEARS tab can show whether it helps before you turn it on; *experiment* compares the two groups.
- **What is kept:** in `~/.platypus/platypus.db`, collection `risks`, the rule, the level, the prudence, the shape of the command (`git reset --hard <ref>`) and the target relative to the project, never the command. It is kept as long as the session summaries (365 days).
- **The interruption (the guard)**, chosen **per project** in the Book's FEARS tab, off by default. It acts only on irreversible actions (level 3) taken without enough prudence, and never on the rules you marked as normal for that project. It answers Claude Code's `PreToolUse` with `permissionDecision: "ask"` and the reason: Claude Code takes the automatic approval away and asks you, showing the reason. Platypus never answers "no" for you and never changes the command. Three modes:
  - **Off:** Platypus only warns (the fear in the office and, if it is on, the message to the agent).
  - **Automatic:** Platypus estimates whether someone can answer. It asks only in an interactive session (command line, desktop app, IDE, Cowork) where you wrote in the last 30 minutes, and not for a background subagent. Otherwise it lets the action run, warns only, and the Book's FEEDBACK tab notes that it would have asked. It is an estimate: it can ask when you have just left, or stay silent in a session it does not recognise.
  - **Always:** it asks every time. In a session where nobody can answer (`claude -p` in a script, a background agent), Claude Code turns the question into an automatic refusal and the action does not run. Choosing it asks for one confirmation.
- **Rules that are normal here:** in the same tab, *NORMAL HERE* next to a rule ("here `terraform apply` is normal") silences both the interruption and the message to the agent for it, in that project only; *CANCEL* undoes it.
- **What it needs:** the feedback hooks with `PreToolUse` (OPT → *Feedback to the agents*). If they are missing or from 2.13, the FEARS tab says so. If Platypus is closed or slow (over 300 ms, within the hook's 3-second timeout), Claude Code goes on as if the interruption did not exist.
- **Changing it:** only from the office on this computer; the server refuses requests from other origins.


## More precise meaning (optional)

The context bubble and the north star in the map of reality measure what an agent is talking about. Comparing words (lexical, TF-IDF), "fix the login" and "repair the authentication" look far apart; a neural model also understands synonyms. Platypus uses one on its own if a local Ollama with an embedding model is running, otherwise it stays lexical. **Options → Meaning engine** shows what is in use and lets you choose (lexical only turns it off); everything stays on your computer.

- **Ollama** (if you already use it): start Ollama and download an embedding model, for example `ollama pull qwen3-embedding:0.6b` (about 0.6 GB, multilingual, the best one measured on Italian and English). Platypus talks to it only at `http://127.0.0.1:11434` (or another address of this computer: other hosts are refused) and never downloads models itself; the options show the command if a model is missing.
- **ONNX model** (without Ollama): `npm run embed:onnx:install` installs the npm packages of `optional/embed-onnx` (about 380 MB) and downloads `onnx-community/Qwen3-Embedding-0.6B-ONNX` (about 585 MB) into `~/.platypus/models/`. It tells you the sizes and asks before downloading. This download, from registry.npmjs.org and huggingface.co, is the only network call of this feature; after that the model runs locally in a background thread. It is the same Qwen3 model as on Ollama, in a smaller, quantized version: a little weaker than on Ollama, but clearly better than the lexical engine, so automatic mode uses it when Ollama is not running. If you installed the old ONNX model (e5-small) with 2.12, run the command again: the old model is no longer used.
- **What stays local:** snippets of the agents' text go only to the local model and are never written to disk; the cache (`~/.platypus/embed-cache/`, at most 50 MB per model, can be cleared from the options) holds only vectors and hashes.
- A neural model is used for the drift judgement only once it has been calibrated (`node scripts/embed-eval.js --source ollama --model <name>`); six Ollama models are calibrated already (qwen3-embedding 0.6b and 4b, embeddinggemma-2, snowflake-arctic-embed2, nomic-embed-text-v2-moe, bge-m3). For any other model the north star says "not measurable" rather than guessing.

## Browser mode

```sh
npm run web      # or: node scripts/launch.js --web
```

Browser mode needs only Node.js: no Electron, no `npm install`. Open `http://127.0.0.1:47800/`. You only lose the tray icon and OS notifications.

## Tauri shell (optional, experimental)

Electron stays the default and needs nothing of this. The Tauri shell in `shells/tauri/` is there to compare size, memory and start-up time; to build it from source you need, on top of Node.js:

- **Rust** 1.90 or newer, through [rustup](https://rustup.rs).
- **Windows:** the Microsoft C++ Build Tools with "Desktop development with C++", and `rustup default stable-msvc`. WebView2 is already part of Windows 10 (1803 and later) and Windows 11.
- **macOS:** the Xcode Command Line Tools (`xcode-select --install`), macOS 10.15 or newer.
- **Debian / Ubuntu:** `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`
- **Fedora:** `sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel` and `sudo dnf group install "c-development"`
- **Arch:** `sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg xdotool`

Then `npm run tauri:build` once (the first build takes several minutes) and `node scripts/launch.js --shell tauri`. Without a build, the launcher explains how to make one and opens Electron.

## Updating and uninstalling

To update, run `git pull` and launch again. Dependencies re-sync automatically.

To uninstall:

1. Run `npm run hooks:uninstall`, and `npm run hooks:uninstall -- --feedback` if you installed the feedback hooks.
2. Untick *Start when I log in* in the tray menu.
3. Delete the repository folder.
4. Optionally, also delete:
   - `~/.platypus`: the settings and the history database `platypus.db` (Workshop book, statistics, messages to the agents, steps and session summaries), with its backups;
   - the window preferences folder `Platypus` under AppData (Windows), Application Support (macOS) or `~/.config` (Linux).

### The Workshop book

The lessons Platypus deduces from your sessions live in the history database, `~/.platypus/platypus.db`, under a key of the project: the `origin` remote of its git repository without any credentials, or the folder when there is no remote. Two clones of the same repository share one book. The database never holds the project's folder, the text of your prompts or the output of commands. Nothing leaves your computer.

The book learns from the open sessions once a minute and, when a project has an open session, rereads that project's past sessions by itself in the background (every 6 hours at most; a session already read and unchanged is skipped).

- To forget a single lesson: open the Book (BOOK on the floor's notice board, or WORKSHOP in the lobby) and press FORGET.
- To forget all the books, and the rest of the history: close Platypus and delete `~/.platypus/platypus.db` (with `platypus.db-wal` and `platypus.db-shm` next to it, if they are there). Up to 2.12 the books were files in `~/.platypus/bottega`: 2.13 no longer reads or writes them.
- To stop learning: OPT → *The Workshop book learns from sessions*. Grandpa has his own switch next to it.
- If you added the book's section to a project's `CLAUDE.md`, it sits between `<!-- platypus:bottega:start -->` and `<!-- platypus:bottega:end -->`: delete those lines to remove it. The previous version of the file is in `CLAUDE.md.platypus-backup`.

### The history

From 2.13 Platypus keeps a history of your sessions in `~/.platypus/platypus.db`, an SQLite database built into Node.js (no extra program). It holds only facts derived from the sessions: for each action the tool, the file relative to the project, the outcome, the shape of the error and the first words of a command; for each session counts (actions, errors, loops, stuck phases, claims without evidence), model, cost and times. Never the text of your prompts, the agents' replies, the output of commands, the contents of files, credentials or e-mail addresses; absolute paths outside the project become a hash with the file name. Nothing leaves your computer.

- **What you see:** the Book's HISTORY tab (weekly lines per project, a sentence like "loops: fewer than a month ago", always with the number of sessions behind it, and a search over the stored steps by file, command or error), the trend line of the daily report, and the experiment results in the FEEDBACK tab.
- **How long it is kept:** steps 90 days, session summaries and messages to the agents 365 days, lessons with a low weight 180 days, daily statistics forever. Each can be changed in OPT → *ARCHIVE*, with a size limit (200 MB by default: over it, the oldest steps go first).
- **OPT → *ARCHIVE*** also has COMPACT (gives the freed space back to the disk), EXPORT… (one JSONL file per collection, by default in `Downloads/platypus-export-<date>`) and FORGET A PROJECT…. *Forget this project* is also in each Book: it removes everything about the project from the database, its backups and the 2.12 files.
- **If the database cannot be used** (damaged, written by a newer Platypus, read-only folder), Platypus keeps working without history and says so in a yellow bar; a damaged file is set aside as `platypus.db.broken-<date>` and a new one is created at the next start. Before each schema change a copy is kept as `platypus.db.bak-<version>` (the last two).
- **To delete it all:** close Platypus and delete `platypus.db` with `platypus.db-wal` and `platypus.db-shm`, and the `platypus.db.bak-*`, `platypus.db.broken-*` and `legacy-<date>/` next to it.

### Going back to 2.12

From 2.13 the Workshop book, the statistics and the log of the messages to the agents live in one database, `~/.platypus/platypus.db`. The first time 2.13 starts, it copies them there from the files 2.12 used (`bottega/`, `stats.json`, `feedback/`). Those files are neither changed nor deleted, and a second copy of them is kept in `~/.platypus/legacy-<date>/`.

So going back works: check out 2.12 and start it, and it reads its own files as they were when 2.13 first ran. What 2.13 learned after that stays in the database, where 2.12 does not look. If you return to 2.13 later, it carries on from its database: the old files are imported only once.

One exception: when you use *Forget this project* in 2.13, the project is also removed from those 2.12 files and the backups next to the database (`platypus.db.bak-*`, `platypus.db.broken-*`, `legacy-<date>/`) are deleted, so 2.12 will not show it either.

## Special cases

- **WSL**: on Windows the office also follows Claude Code inside *running* WSL distributions: for each one it reads the `.claude` folder of the distribution's default user only. The option "WSL: also follow the other Linux users, root included" (off by default) reads every user's folder. Hooks inside WSL can't reach Windows' `127.0.0.1` unless WSL mirrored networking is on; without it, the office works from the transcripts. You can also run Platypus inside WSL (`./start.sh`, with WSLg).
- **More `.claude` folders**: OPT → *Other Claude Code folders*, or the `PLATYPUS_CLAUDE_DIRS` variable (separated by `;`).
- **Cowork**: desktop-app Cowork sessions are found in the Claude app folder (on Windows `%APPDATA%\Claude\local-agent-mode-sessions`; the card shows the title chosen in the app, and sessions archived in the app are not followed). Cloud Cowork sessions (from phone or web) leave no files on your computer and can't be shown.
- **Corporate proxy**: `npm config set proxy …` / `https-proxy …`, or `ELECTRON_MIRROR=<internal mirror> npm ci`. Browser mode downloads nothing.
- **Private repository**: `gh auth login`, then `gh repo clone <owner>/platypus`, or use SSH keys.

## Tested on

What was tried on real systems, and what was not. Dates are when the test was run; the structure of other apps (Claude Code, the Claude desktop app) can change after that.

| System | Version | Date | What works | Limits |
|---|---|---|---|---|
| Windows 11 Pro (x64) | build 26200, Node.js 24, Windows Terminal | 2026-11-18 | clean clone in a folder with a space, `start.cmd`, update after a `git pull`, browser mode without Electron, Start menu entry, notifications (a click opens the right floor), tray menu, *Start when I log in*, `npm run shortcut`, mini mode on three screens, permissions from the speech bubble (YES / ALWAYS / NO, two at once, timeout, Platypus closed) with Claude Code 2.1.11, feedback hooks, finding the Cowork sessions of the Claude app (Microsoft Store version 6.6395; checked on its folders and on a fake copy, not on a session running at that moment) | not tried: Windows 10, arm64, VS Code, JetBrains, WSL, a Cowork session running right now. *GO TO WINDOW* picks the terminal window by name and title, so with several Windows Terminal windows it may pick the wrong one |
| macOS (Intel) | macOS 15 runner on GitHub Actions, Node.js 22 | 2026-11-18 | all engine tests, the window with the demo, mini mode, the map of reality, the shortcut app (`Platypus.app`, valid `Info.plist`, icon), the start-at-login file | tried only by the automatic checks, not by a person: no notifications, tray, permissions or Cowork. Apple Silicon not tried |
| Linux (Ubuntu) | Ubuntu runner on GitHub Actions, Node.js 22 and 24, X virtual display | 2026-11-18 | engine tests, the window with the demo, the menu entry and the start-at-login file | tried only by the automatic checks: no tray, notifications, *GO TO WINDOW*, Wayland or Cowork (the official Claude desktop app for Linux is in beta, its folder layout is not confirmed) |

## Troubleshooting

| Problem | Fix |
|---|---|
| `node` not found | Install Node.js and reopen the terminal (`start.sh` loads nvm by itself). |
| "Node.js 22.13 or newer is required" | Update Node.js with the command in the message (`winget install OpenJS.NodeJS.LTS` on Windows, `brew install node` on macOS, `nvm install --lts` with nvm) and reopen the terminal. Browser mode needs it too. The Tauri shell uses the `node` found in the `PATH`, or the one in `PLATYPUS_NODE`. |
| Windows: `start.cmd` "is not recognized" in PowerShell | PowerShell does not run files from the current folder by name: type `.\start.cmd`, or double-click it. |
| Windows: *Start when I log in* switches itself off or on | Windows keeps one start-up entry named `com.platypus.desktop` for every copy of Platypus on the computer (a clone, a packaged build). Turn it on from the copy you want to keep. |
| `npm ci` hangs on first launch | Network or proxy (see above). Meanwhile, use `npm run web`. |
| Linux: "SUID sandbox helper binary … not configured correctly" | Some distributions (e.g. Ubuntu 24.04) block Electron's sandbox. The launcher retries with `--no-sandbox` automatically. To always use it: `PLATYPUS_NO_SANDBOX=1 ./start.sh`. |
| Linux: no tray icon | GNOME needs the *AppIndicator and KStatusNotifierItem Support* extension. |
| Linux: "GO TO WINDOW" does nothing | On X11, install `xdotool` or `wmctrl`. On Wayland it works on KDE Plasma (via KWin, needs `gdbus`), Hyprland and Sway; GNOME does not allow it. |
| Linux (Wayland): `PIN` does not stay on top / the window does not reopen where it was | Wayland does not allow it: use *XWayland compatibility* (see [Wayland](#wayland)). |
| "Port 47800 is already in use" | The office is already open, or another app uses the port. Run `PLATYPUS_PORT=47810 npm start`, then reinstall the hooks. |
| Windows: no notifications | Launch once so the Start menu entry exists, and check *Settings → System → Notifications*. |

Desktop window messages are logged to `~/.platypus/launch.log`.
