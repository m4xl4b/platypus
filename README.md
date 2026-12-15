# Platypus

An 80s pixel-art office building where you watch your **Claude Code** agents at work, in real time.
Runs on **Windows, macOS and Linux**: clone it with git and launch it, no installer needed.

*Versione italiana: [README.it.md](README.it.md).*

![An office floor](docs/img/piano.png)

## What it does

- **One floor per Claude Code session**, with an elevator and a board in the lobby. Each floor is an org chart: the boss's office (CLAUDE), the subagent rooms grouped by type, the department heads' departments, and speech balloons showing what everyone is doing.
- **Permissions from the balloon**: when an agent asks for permission, answer **YES / ALWAYS / NO** right in the office, or in the terminal as usual.
- **Costs and tokens** per floor and over time, **alerts** (stuck agent, repeated errors, budget exceeded), **archive and replay** of past sessions, **daily report**.
- **Map of reality** for each agent: the territory it knows (with fog over what it has never seen), its trajectory through a 7-dimensional space, the context bubble and the task's north star (experimental). The charts zoom with the mouse wheel and move by dragging.
- **Map versus territory**: files an agent read that have changed since (stale memories), paths it looked for or mentioned that don't exist (invented paths), and its claims ("tests pass", "I fixed X") checked against what it actually did in the same turn, with a grounding index. In the office: a clock next to the head, a dashed balloon with "no evidence".
- **Surprise and causes**: a seismograph of the failures, as tall as they were unexpected; whether the agent corrects itself, insists or stops; whether its first edits touch the files the error points to, up to the test that turns green again. In the office: a "!?" above the head and a grey cloud for whoever insists.
- **Workshop book and Grandpa**: the memory of each project, deduced from its sessions (flaky commands, fragile files, known fixes, traps…). Grandpa walks to the desk of an agent about to repeat a known mistake and tells the lesson; the Book can propose a section for the project's `CLAUDE.md`, written only after you confirm.
- **Fear and scars**: an agent does not feel what cannot be undone, so Platypus notices it for it. A risky action taken with prudence (a commit first, a dry run, a look) makes the character sweat; one taken without brings Grandpa to the desk, with a DANGER or IRREVERSIBLE stamp. If damage follows (files gone, errors, "you deleted…"), the character keeps a scar and the Book a lesson. The permission balloon says how risky the action is and whether it can be undone, and the daily report and the Book's FEARS tab count missed fears and scars. Per project, the Book can also turn on the **interruption**: before an irreversible action without prudence Claude Code asks you first, always or only when Platypus estimates someone is there to answer. Platypus is not a protection: it recognises known patterns and can miss what it does not know.
- **Feedback to the agents** (off by default): Platypus can tell an agent what it sees, through separate Claude Code hooks that you install from the options after seeing the exact lines. Three features can be turned on: the project's lessons at session start, Grandpa's lesson right after a known trap, and a nudge out of a loop when the same command fails the same way twice. Three more only run in *shadow* for now, recording what they would have said without saying it: an edit over another agent's change, "tests pass" with no test run, and a reminder of the task when an agent drifts. Messages are rare, signed "Platypus" and always in English (the model reads them); the agent's balloon shows them, and the Book's FEEDBACK tab lists them with what the agent did next.
- **The parcel**: every call to Claude is a parcel, and the PARCEL view of the map of reality opens it: one bar per call, growing until a compaction, with your prompt in bright yellow so you see how thin it is; what each call is made of (fixed part, memory, conversation, tool results, Platypus's own context), what came from the cache, the indicative cost, and the blocks that weigh most because they travel again in every call. Every number says whether it is measured, derived or estimated. In the office, envelopes cross the floor when a lead hands a task to a subagent and come back thinner with the result: click one to read the letter and its compression ratio. Rebuilt from the transcripts on your computer (local Cowork sessions too), with no network. The chart has a time axis with the pauses and compactions marked; where Claude Code 2.1.3xx records the request it sends, an opened call is split by the text really sent (`≡ exact`) and estimates what each MCP server costs in every call.
- **Comparing sessions**: when one session goes better than another, Platypus helps you see whether the difference may come from the prompt, the context, the harness or the loop. COMPARE (from an archive row or a floor's board) puts two sessions side by side: what was set up differently, layer by layer, what went differently during the work, and the outcomes. PATTERNS looks at many sessions of the same kind of task and shows what goes with better or worse outcomes, with the number of sessions on each side and a 95% interval, allowing for the many comparisons made at once. EXPERIMENTS runs the same task in variants that change one layer at a time, checks that nothing else changed and gives a verdict only at the planned number of runs; for developers, `npm run experiment` can make the runs with Claude Code in a throwaway clone (it spends money and runs agents with nobody watching). Platypus keeps only numbers, names and hashes, never text, and says "associated, not proven": with real sessions the task and chance count too. Details in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#comparing-sessions-srccorecompare).
- **Workflows and teams**: the agents of a Claude Code Workflow sit together in a room per run and phase; the TEAMS panel (W key, or the button on the floor's notice board) shows every run with its phases, progress, failures, cost and times, an analysis when it ends (longest and most expensive phase, slowest agent, failures, redone tasks), the teams and departments with who is working or waiting, and the messages agents send each other. The lobby board and the archive show where workflows ran.
- **Office life**: the cat on the keyboard of whoever is stuck, the annoying coworker (you pick the name), HR scolding whoever knocks over a whiteboard, parties for commits and green tests, night time, outfits for holidays and weather, age and superhero capes based on model and effort.
- **Relax area**: a RELAX door in the atrium (or the R key) leads to the cafeteria, where employees sit at the tables and on the sofas, grab a coffee, and one eats a banana (and gets teased for it); hovering an employee shows their plausible yet absurd job title; four arcade cabinets (Pac-Man, Tetris, Space Invaders, Frogger) are playable by clicking on them.
- **Energy saving**: OPT → OFFICE LIFE → *Energy saving* draws the office at most 15 frames per second, without weather at the windows, confetti or decorative animations, and updates the map of reality less often; *Automatic*, the default, turns it on in mini mode and, when the system reports it, on battery.
- **Italian and English**, with a structure ready for more languages.

What's new in each version is in [CHANGELOG.md](CHANGELOG.md).

| | |
|---|---|
| ![The lobby with the board](docs/img/atrio.png) | ![Permissions from the balloon](docs/img/permesso.png) |
| ![Map of reality](docs/img/mappa.png) | ![Context bubble and north star](docs/img/bolla-stella.png) |
| ![Map versus territory](docs/img/mappa-territorio.png) | ![Grandpa tells a lesson from the Workshop book](docs/img/nonno.png) |
| ![A missed fear: Grandpa and the DANGER stamp on the desk](docs/img/paura.png) | ![The parcel of every call](docs/img/pacco.png) |
| ![COMPARE: two sessions of the same kind of task, layer by layer](docs/img/confronto.png) | ![PATTERNS: what goes with fewer claims without evidence, allowing for many comparisons](docs/img/schemi.png) |

## Quick start

You need **[Node.js](https://nodejs.org) 22.13 or newer** (and Git to clone). The launcher installs everything else on first run.

```sh
git clone https://github.com/m4xl4b/platypus.git platypus
cd platypus
```

| System | Launch |
|---|---|
| Windows | double-click **`start.cmd`** (or `npm start`) |
| macOS | double-click **`start.command`** (or `./start.sh`) |
| Linux | `./start.sh` (or `npm start`) |

The first launch downloads Electron (about 120 MB) and takes a minute; later launches are instant.
To get an icon on the Desktop or in the applications menu: `npm run shortcut`.

**Without installing anything** there is browser mode, which only needs Node.js: `npm run web` (or `node scripts/launch.js --web`).

The full guide, with details for each system and fixes for the most common problems, is in [docs/INSTALL.md](docs/INSTALL.md).

### Updating

```sh
git pull
```

On the next launch the dependencies update themselves, if they have changed.

## Connecting Claude Code

The office already reads the transcripts Claude Code writes to the `~/.claude` folder. For instant events and permissions from the balloon, connect the **hooks**:

- the app asks you on first launch, or
- system tray icon menu → *Connect to Claude Code*, or
- `npm run hooks:install` (to remove them: `npm run hooks:uninstall`).

The hooks are added to `~/.claude/settings.json`. Your settings stay intact, and the first time a copy is saved to `settings.json.platypus-backup`. They apply to sessions opened after installing. If the office is closed they fail silently and Claude Code works as usual.

The **feedback hooks**, the ones that let Platypus talk to the agents, are separate and never installed together with these: OPT → *Feedback to the agents* → INSTALL THE FEEDBACK HOOKS… shows the lines before writing them, or use `npm run hooks:install -- --feedback` (and `npm run hooks:uninstall -- --feedback`). By themselves they say nothing: each feature is turned on from the options. Details in [docs/INSTALL.md](docs/INSTALL.md#feedback-to-the-agents).

## Privacy

Everything happens **on your computer, read-only**: no cloud, no API keys. The office server only listens on `127.0.0.1:47800` and rejects requests from other hosts or from websites. The only outside connection, optional, is the weather (Open-Meteo, only the city name chosen in the options; turn it off by leaving the city empty). The neural meaning (Options → Meaning engine, automatic by default) uses only a model on your computer: a local Ollama if one is running, or an ONNX model that `npm run embed:onnx:install` downloads once, after asking.

## Main controls

| Key | Action |
|---|---|
| `↑` `↓` · `1`…`9` · `T` | change floor · go to floor · lobby |
| `G` | map of reality for the selected agent |
| `W` | the floor's teams: workflows, departments and messages between agents |
| `A` | archive and replay |
| `O` | options (language, budget, alerts, characters, weather, folders) |
| `/` | search all floors |
| `M` | mini mode, always on top |
| `D` | demo |
| `H` | help and legend |

## For developers

```sh
PLATYPUS_DATA_DIR="$(mktemp -d)" npm test   # checks on engine, API, hooks and translations (nothing to install)
npm run i18n:check  # strings to translate
npm run start:demo  # window with the demo
```

- The tests only start with `PLATYPUS_DATA_DIR` pointing into a temporary folder, so they never write into your real `~/.platypus`.
- The **engine** (`src/core`) is pure Node.js, with no dependencies: it reads the data, keeps the state and serves the interface and the API over HTTP.
- The **interface** (`renderer/`) is a static web page: the same in the desktop window and in the browser.
- The **window** (`src/main.js`) is a thin Electron shell; the details, and how to replace it with Tauri, are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- To contribute: [CONTRIBUTING.md](CONTRIBUTING.md).

If you want, you can also build binaries for each system (`npm run dist:win`, `dist:mac`, `dist:linux`), but that is not the intended way to distribute it.

## Why the name

The name was chosen on purpose. Platypus is the English name of *Ornithorhynchus anatinus*, a small semi-aquatic mammal that lives in eastern Australia and Tasmania. It is one of the few mammals that lay eggs (the monotremes), and yet it feeds its young on milk, even though it has no nipples: the milk seeps out through patches of skin on the mother's belly. It also has a bill like a duck's and webbed feet. When the first specimen reached England at the end of the eighteenth century, people suspected a fake, stitched together from parts of different animals. George Shaw of the British Museum, who first described it in 1799, looked for the stitches and, finding none, had to accept that the animal was real. Decades of debate followed about where to place it: it was a mammal, but it had traits thought to belong to reptiles and birds. In the end it was the classifications that had to adapt to the platypus, not the other way round.

The name recalls the confusion that artificial intelligence, and agentic AI in particular, is causing today. An agent, too, holds together traits that until now belonged to separate categories. It is software, yet it decides which steps to take, uses tools and acts on our behalf. It is not a person, yet we hand it tasks as we would to a colleague. Placing it is just as hard.

*To Xenia, for the inspiration.*

## License

[MIT](LICENSE) © 2026 Massimiliano Pane.
Fonts: Press Start 2P and VT323 (SIL Open Font License, included in `renderer/fonts`).
