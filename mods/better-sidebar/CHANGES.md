# Changes in this copy

### Sidebar width and badges

- Drag the right edge to resize freely. Release below 160 px to fold to a 76 px column of pinned workspaces. Double-click the edge to restore the previous width.
- Workspace icons and tabs show an exclamation mark when an agent needs attention or a blue dot for unread results. The spinner stays visible while other work continues. Reading one result leaves other unread results intact.

### Workspace activity

- Pins, workspace rows and folder counts share the live Agents tree. A working helper counts once under its top-level agent, even across machines or through a parent without a pane. Stale workspace status no longer keeps a spinner running.
- Agents uses the same ancestor chain for section counts. A grandchild with a pane stays reachable under its parent, through its own pin and on the narrow rail. Detaching it restores its independent row.
- A folded repository includes its hidden worktrees. Each pin shows only its own workspace. Working indicators can appear alongside blocked alerts and pull request badges. Agents priority sections and pinned-agent ordering stay unchanged.

### Workspace shortcuts

- Pin or unpin a workspace from its `my-menu` context menu. Icon shortcuts above both sidebar tabs follow pin order and show live working spinners. Pins follow their workspace across connected clients without changing list order. The strip disappears when no pinned workspace is available.

### Workspace pin storage

- Each owner stores its bare workspace IDs in `data/workspace-pins.json` under its Herdr home. The sidebar uses the local app home and assumes the default `~/.config/herdr-app` on remote machines. A 28 px avatar sits in a 40 px button. Shortcuts wrap, scroll after three rows, and use the same project settings as the list. Only live workspaces on ready machines appear. Reconnecting reloads the owner's file.
- Version 1 stores `pins` and `changed` maps. A positive pin value is the time in milliseconds, zero means unpinned. Each client sorts oldest first and uses live agent and terminal data for working indicators. Keep device clocks synchronized. Legacy `better-sidebar.pinned-spaces` arrays supply missing entries in their original order when the owner becomes available. Zero entries prevent old clients from restoring removed pins.
- The sidebar reads files with Herdr's native API every three seconds and on changes to the connected machines or menu queue. Remote home discovery is cached. Only writes require Python 3 with POSIX file locking on the owner. Writers compare the original contents under lock and atomically replace the file. Conflicts retry from fresh data. Failed reads and invalid files are never treated as permission to overwrite them.
- The shared `better-sidebar.pin-requests` queue survives popup closure and restarts. The sidebar acknowledges completed requests by ID and timestamp. The `better-sidebar.pin-order` menu mirror is local to each client.

### Project settings across devices

- Project Settings and New Worktree now read the project owner's `~/.config/herdr-app/data/project-settings.json`. Projects are keyed by main checkout path on that machine. Identical paths on two machines keep separate settings. The list and pinned shortcuts share the owner's display name and icon, including custom Paddock images cached locally.
- Each machine imports its own legacy settings. Old remote settings require explicit import. Resetting a project leaves an empty entry so the previous values stay cleared. Conflicting edits require a fresh read. Remote worktree setup scripts require a Run or Skip choice unless already set to skip.
- Run `node mods/project-settings/device.check.cjs` and `node --experimental-vm-modules mods/better-sidebar/views/pins.check.cjs` to test both features with isolated temporary directories.

### Sidebar tabs

- `main.js` and `views/sidebar-tabs.js`: Spaces and Agents now share one full-height sidebar slot under persistent Workspaces / Agents tabs. Both view instances stay alive across switches; the Agents tab shows a blocked-agent count, and `toggle-agents` switches tabs. The previous inline Agents switch and footer panel toggle are removed; inline agents remain enabled in Workspaces.
- `layouts/orca.json`: removed the separate, hidden `agents` block and made `sidebar-lists` a single full-height block. Deploy this layout change together with the mod so the old split is removed.
- `views/sidebar-tabs_test.js`: covers the default, switching, invalid stored values and blocked count.

- `views/space-agents.js`, `views/footer.js`, `views/spaces.js`, and `views/panel-toggle.js`:
  route the Agents button and shortcut through one mutual-exclusion switch that repairs stale panel/inline state.
- `keys.json`: bind Orca `ctrl-1` and `ctrl-4` to `better-sidebar.toggle-agents`.
- `views/space-agents_test.js`: cover normal switching, stale-state repair, and layouts without an Agents panel.

This mod is Better Sidebar 3.0.0 from [munza/herdr-mods](https://github.com/munza/herdr-mods)
(Apache-2.0, see `licenses/` and `THIRD_PARTY.md` at the repository root), modified for the Orca layout.

Modified files:

- `views/folders.js` and `views/spaces.js` run folder disk reads/writes through a
  long-lived sidebar worker (so closing dialogs/menus cannot drop remote `exec` calls),
  coalesce rapid edits by version, pass explicit `exec` timeouts, and reap stalled reads
  and writes so retries and remote polling recover automatically.
- `views/spaces.js` docks the drag drop zones (`Take out of folder` / `New folder`) below
  the scrollable list while dragging so they never overlap bottom rows or lose pointer hits
  to rows underneath, activates dragging after 4 px of movement, and hides tooltips during drag.
- `views/agent-title.js`, `views/agents.js` and `views/space-agents.js` show each agent's
  own title or report in both sidebar views, with pane names taking precedence and
  full context available on hover. Titles reuse the existing terminal snapshot.
- `views/spaces.js` and `views/spaces-scroll.js` keep Spaces scrolling, thumb
  dragging, active-row reveal and the collapsed width aligned with the current zoom.
- `views/agents.js` and `views/row-window.js`: build only nearby Agents rows, with
  overscan and a draggable scrollbar. Ordering, group folds and row controls remain available.
- `views/spaces.js` and `views/render-panes.js`: reuse the existing Git check's pane snapshot
  for checkout and tab-label rendering. Those fields refresh on that check's 250 ms cadence;
  actions and other live sidebar data continue to use current state.
- `views/render-batch.js` and `views/agent-tree.js`: share terminal data and the indexed
  child tree between sidebar renders in the same JS turn. Keyboard actions still read current data directly.
- `views/agent-tree.js`: index live child terminals once for inline Spaces agents and summaries.
- `views/agents.js` reads the layout once per render. `views/spaces.js` reads the inline
  agent switch and space colors once per render.
- `views/spaces.js` and `git/checkouts.js`: reuse indexed checkout machine names in
  Git polling and skip serializing navigation order when the cached array is unchanged.
- `main.js`: registers the `card` and `groups` views.
- `views/folders.js`: each machine keeps its own `data/folders.json` in its Herdr home; the window
  reads them and shows each folder under its machine, and an edit writes only that machine's file.
- `views/spaces.js`: issue badges beside PR badges, both opening the issues mod's viewer;
  a live-ports plug icon on the branch line; the hover card; repo-row hover buttons
  (fold worktrees, menu, new worktree); one section per machine (bold bar, green dot while connected, a
  rule between machines); folders (`views/groups.js`): any space or repo can be filed, by dragging
  it onto a folder header, beside a row in another folder, onto the take-out or new-folder targets
  shown while dragging, or from the space menu's "Move to folder…"; folders live on the machine
  they were made on and show only there, fold per machine, sum their
  agents when folded, and a drag never leaves its machine; going to a space opens its machine,
  folder and repo; the space menu is `my-menu`;
  agents and their sub-agent trees drawn under each space (header "Agents" switch, which
  hides the Agents panel), the fold chevron hides a space's worktrees and agents together;
  a moon and "Asleep" on a space the hibernate mod put to sleep; every + (Spaces, a machine's
  header, "New space there") starts beside the selected space in its current folder when
  targeting that machine; otherwise it uses that machine's home.
  "New space" from a folder header's + (or the new-space-here shortcut on a filed space) is
  filed into that folder once it appears, and the folder opens if it was folded; the note
  follows the space while its Git key settles (repo unit, not a stray `space:<id>`), never
  steals an already-filed repo, and is dropped when it expires or its folder is deleted.
  A filed space whose folder changes (a `cd` into another repo, or out of Git) stays in its
  folder: the folder follows it to the new key (`views/follow-key.js`), unless that repo is
  already filed elsewhere; a repo it leaves stays filed.
  It shares its drawn space order, and `agent.next` / `agent.prev` follow that order.
  The list scrolls itself (wheel, a draggable thumb) so it can follow the active space's row.
  Rendering and polling share indexed checkout data within each pass, and the space navigation
  order is reused when its inputs stay the same. Inline agent trees are indexed once per render.
- `views/panel-toggle.js`: also takes `next-space` / `prev-space`, stepping through spaces in the list's order,
  and `next-agent` / `prev-agent`, stepping through agents as the list draws them (sub-agents under their parent).
- `views/find-node.js`: `hasSpacesView`.
- `views/ui.js`: exports `RADIUS`.
- `views/footer.js`: adapted to this layout; "N agents · N need you" while agents show in spaces.
- `views/agents.js`: sets agent order only when the layout has no spaces list; exports its helpers (status mark, icon, labels, durations) for the spaces list;
  a sub-agent kept as a pane shows only nested under its parent (not also
  as its own row), and clicking it focuses its pane instead of peeking.
  Agent tab labels reuse a pane snapshot and cache each tab's label within the render.
  Agent space names and space group headings include their nested folder paths.
- `views/agents.js` and `views/agent-folders.js`: in Priority, two or more agents of one folder in the
  same section gather under a clickable row aligned with agent rows. It shows stacked program icons,
  the merged path as one tinted block in the folder's color (plain text when it has none), a count
  with an expand chevron, the newest change, and the section's state in both fold states. Folders
  with the same path on different machines share one row. The block color comes from this computer's
  folder, else another machine's. Needs you starts open, Done,
  Working and Idle start folded; a person's folds are kept in `localStorage` (`agents.folder-folds`).
  Rows inside a folder are indented and drop the folder path. A folded row holding the focused agent
  is highlighted. Pinned and the rail are not grouped. With Priority selected, the sort menu
  indents "Group by path" and "Group by folder name" under it, without their own icons: the full path
  (`shared("agents.group-folders")`, the default), the folder's own name
  (`shared("agents.group-folder-names")`, so the same name under different projects is one tag
  and a row keeps its project prefix), or neither. Picking one clears the other and stays on
  Priority; picking it again goes back to flat rows. Other sorts hide them. Agent order follows the drawn rows.
- `views/agent-workspaces.js`, `views/agent-sleep.js`, `views/agent-tree.js`, `views/ui.js`,
  `views/agents.js` and `views/space-agents.js`: inside a section (and inside a folder row),
  agents of the same workspace gather under one clickable workspace line matching folder rows
  (stacked program icons, shared prefix, count with chevron; folded rows show newest duration,
  most urgent state including sub-agents, and focus highlight). Folders whose members all belong
  to one workspace merge directly onto the folder line (`folder / workspace`); mixed folders keep
  single rows first and workspace groups below. When all members of a workspace group share one
  remote machine, the borderless `MachineTag` lifts once to the group line while cross-machine
  sub-agents keep their own server/monitor tag. `Working` and `Needs you` section headers count
  matching sub-agents. Folds are kept defensively in `localStorage` (`agents.workspace-folds`),
  open by default, and keyboard navigation order follows the drawn rows. Grouped-by-space sort
  and single-member workspaces stay inline.
- `git/pr-status.js`: finds each checkout's issue (git-config link, PR closing references,
  "Closes #N", or a branch number checked against GitHub) and carries it with the PRs.
- `mod.json`: settings for this layout, including `agents.sleep_after` (default `24h`).
- `views/agent-sleep.js`, `views/agents.js` and `views/space-agents.js`: an idle agent quiet for
  that long is Sleep. In Priority it sits in a Sleep section after Idle, folded until opened
  (the choice is kept in `agents.section-folds`). A focused agent, a Done hold, a working or
  blocked child, or a missing timestamp stays out of Sleep. `since` from the core wins over
  the local stamp. Spaces rows use the moon and dimmer text. Rank numbers for the older
  sections are unchanged, so `sec-4` is still Needs you and saved folder folds stay put.
- `views/sidebar-settings.js` and `mod.schema.json`: both views merge the same defaults, and
  Better Config can edit `git.retry_after`, `pull_request_status` and `agents.sleep_after`.
- `views/spaces.js`, `views/agents.js` and `views/panel-toggle.js` skip polls, `hc` and command
  loops while `checking()`, so `herdr-app check` does not warn.

Added files: `views/card.js`, `views/groups.js`, `views/space-agents.js`, `views/space-nav.js`,
`views/file-new-space.js`, `views/follow-key.js`, `views/agent-sleep.js`, `views/sidebar-settings.js`,
`git/project-icons.js`, and icons
(`bot`, `moon`, `copy`, `ellipsis`, `external`, `folder`, `folder-plus`, `github`, `issue`, `issue-closed`,
`panel-bottom`, `plug`). `mod.schema.json` is restored so Mod settings can edit the durations.
Removed: `icons/sliders.svg`.

## 本地定制

按仓库展示已打开及未打开的 worktree，保留项目入口，支持快速创建和 Codex 自动命名、分支状态同步及 Windows 路径处理。
