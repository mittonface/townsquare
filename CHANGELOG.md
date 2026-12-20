# Release Notes

### Version 2026.12.20-2305
- The Wraith can play in voice (#395): from the Wraith's token the storyteller switches it from watching the night wakes on screen to listening in on the storyteller's private night chats. At night the Wraith picks, in the Session panel, closed, hidden (it hears and sees the chats secretly, its microphone and camera off and invisible to everyone there) or obvious. Each good player the storyteller invites into a chat has a 7% chance (set from the token) of catching a hidden Wraith; with an evil player, or an obvious Wraith, there is no roll. Only the storyteller sees the result, in the Chats panel, with a button to pull the Wraith in: it then joins the chat, seen and heard, until that player leaves, and goes back to listening hidden. Nobody else can tell the Wraith is listening.

### Version 2026.12.20-1813
- The storyteller can open the Wake panel from the night order: each character in play has a Wake button that pre-fills the seats holding it. (#397)
- The Wraith works on screen (#354): while a Wraith is in play (switchable from its token, and off once it dies), the Wraith player picks their eyes each night in the Session panel (the wifi icon) and can switch at any time: closed, peek (a Log in that panel shows who the storyteller wakes, not what) or open (it shows what each woken player is shown and answers). The Wraith sees only wakes sent after it looks, never earlier ones. With open eyes, each wake of a player who isn't evil has a 7% chance (set from the Wraith's token) that the player is told "The Wraith saw you wake". The storyteller's night log shows what the Wraith saw and each roll. Nobody else can tell the Wraith is looking.

### Version 2026.12.20-1702
- Self-hosters can keep uploaded avatars in an S3 or S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, ...) instead of a volume: the server now serves `/avatars/` from the bucket itself (streamed, only content-hashed names under `avatars/`, cached for a year), so it works without a CDN, and `--check-config` checks the bucket answers and accepts the credentials. On the official site CloudFront still serves avatars straight from the bucket (#391). Hosters: optional new variables `AVATAR_S3_ENDPOINT` (an S3-compatible store's URL) and `AVATAR_S3_FORCE_PATH_STYLE` (default `true` with an endpoint); credentials come from `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`.
- A guide to self-hosting without Docker: Node, Postgres and Caddy installed directly, with systemd units for the server and LiveKit, a Caddyfile and example settings, in deploy/bare-metal/ (#390)
- Storytellers can wake players on screen (#389): "Wake player" in a seat's token menu opens a Wake panel to build a message from quick replies, numbers, players, characters, short text and info cards ("This is the Demon", "These are your Minions", "You are"...), for one player or several at once. The player sees "The Storyteller woke you" and answers with Got it, Yes, No, a player, a character or text; the storyteller reads every message and answer in the night log. Nobody else can tell anyone was woken.
- Reminder labels no longer spill outside their tokens: the text scales with the token, is clamped to two lines, and is hidden on tokens too small to read (the full name stays in a tooltip and the accessible label). (#383)
- Licence notices for the bundled noise-suppression code (RNNoise, its WebAssembly build and wrapper) now ship with the app at /THIRD_PARTY_NOTICES.txt, linked from the cog menu's App tab and the README. (#381)
- Self-hosting on a PaaS, as best-effort examples: a `fly.toml` for Fly.io and a `render.yaml` Blueprint for Render (one instance of the published image, managed Postgres, a volume or disk for avatars), and a step-by-step note on using LiveKit Cloud for voice, in deploy/paas/ (#329)
- Self-hosting documentation: a guide to the tiers, the architecture and the Docker Compose path (docs/self-hosting.md), an operations guide for admin, backups, upgrades, security, sizing, LiveKit, monitoring and troubleshooting (docs/operations.md), a "Host your own" section in the README and a fork checklist at the top of infra/README.md; the stale GitHub Pages and pm2 instructions are gone (#327, #328)
- Self-hosting is quicker to set up and to debug: `deploy/compose/setup.sh` asks for your domain and whether you want voice, writes `.env` with strong random secrets and prints the DNS records and firewall ports you need; `node index.js --check-config` checks every setting, the database and its migrations, LiveKit and the built app, and reports every problem at once with how to fix it; the server lists every bad setting when it refuses to start, logs which features are on, and warns about a proxy `TRUST_PROXY` doesn't count, the site missing from `ALLOWED_ORIGINS` and a missing `DATABASE_URL`; `admin.js list-accounts` and `whoami <email>` print account ids (#326). Hosters: run `docker compose exec server node index.js --check-config` after upgrading, and find ids for `SANDBOX_ACCOUNTS` with `docker compose exec server node admin.js whoami <email>`.
- The AWS stack no longer defaults to this instance: Terraform's region, hostnames, repository and OIDC subject have no defaults (production sets them in `infra/terraform.tfvars`, forks start from `infra/fork.tfvars.example`), and the Deploy, Power, plan and smoke workflows have no fallback site or region, so a misconfigured fork gets a clear skip or failure instead of testing this site (#321). Hosters: on a fork of the AWS stack, copy `infra/fork.tfvars.example` over `infra/terraform.tfvars`, set every value, and set the AWS_REGION repository variable; the bootstrap stack's GitHub parameters no longer have defaults.

### Version 2026.12.19-2314
- Reminder tokens now run from each character token straight towards the centre of the circle on every seat, diagonals included, and wrap into lanes beside that line when there are many; the add-reminder button follows them (#369)
- A dead player's ghost vote is spent automatically when a vote they voted in is recorded (not for exiles, or a nomination closed without recording it); the storyteller can still restore it by hand, and the vote panel reminds a dead player that voting uses their ghost vote (#361)
- With the Pope in play, the storyteller can pick Demon bluffs that are characters already in play, and the picker tags them "in play" (#360)
- The God of Ug's Ug hat: the storyteller gives or passes it from the God of Ug's token in the NPCS panel (then a seat) or from a seat's token menu, and can take it off; everyone sees it on the wearer's seat, and the wearer votes twice without losing a second vote they have for another reason (#359)
- The storyteller can click the Ferryman's token (NPCS tab) and choose "Final day: restore vote tokens" to give every dead player their vote token back in one action, optionally telling everyone; the NPC token menu also holds Remove (#357)
- With an Organ Grinder in play, votes are fully secret to players by default: they see only their own vote, no tally, thresholds or block all day, no marked seat, and a dead player's vote token spent in a secret vote shows to others only at nightfall. The storyteller sees everything and switches it with "Stop secret votes" / "Make votes secret" on the Organ Grinder's token; it ends when the Organ Grinder dies. Players can't tell it from the Secret Vote setting, which now hides the same things, and nothing tells them an Organ Grinder is in play. (#356)
- Boomdandy and Fiddler votes, on one "pick a player with a countdown" mechanism: the storyteller starts the Boomdandy's pointing vote from its token menu, or the Fiddler's pick-a-winner vote from the Fiddler's new NPC token menu (then clicks the two contenders). Every seated player, living or dead, clicks the player they pick and can change it while a 10 to 1 countdown runs; picks show live as arrows and counts, lock at the end, and the result (or a tie) shows for everyone. The storyteller resolves it: the app kills nobody and ends nothing. The Fiddler shows "used" once its vote has run. (#355, #358)
- Show the Grimoire to the Spy or the Widow in one click: their token menu now has Show Grimoire and Hide Grimoire. The player sees a read-only "You are viewing the Grimoire" window with every seat's character and alignment, the reminder tokens and the Demon bluffs, as they were when shown (Show again to refresh it); never the vote history, chats, notes or anything else storyteller-only. It ends when they close it, when the storyteller hides it, at dawn, or if they leave their seat. Nobody else can tell it's happening: no other player's, spectator's or storyteller's screen changes, and the server sends them nothing. (#353)
- Roshambo for the Psychopath: the storyteller chooses Start roshambo on the Psychopath's token, then clicks the opponent's seat. Both players get Rock / Paper / Scissors buttons; everyone sees a panel with who is ready, and nobody (the storyteller included) sees a choice until both are in, when both hands are revealed at once with the winner. A tie starts a new round; the storyteller can restart or cancel it, and decides any death themselves (#352)
- The Banshee: "Banshee killed by the Demon" on the Banshee's token menu marks it dead, gives it two votes that it can always use while dead without spending a ghost vote, and (by default) tells everyone; it can be undone. Players with two votes now choose 0, 1 or 2 votes in the vote panel, and [Space] / Raise Hand steps through 1, 2 and back to 0 (#351)
- The Voudon in play brings its voting rules by default: only the Voudon and the dead vote on executions, the dead without spending ghost votes, and no majority is needed (the most votes goes on the block, with at least one vote). The vote panel says so; the storyteller switches the rules from the Voudon's token, and they switch off when the Voudon dies. Exiles are unaffected (#350)
- With a Matron in play, players can't start, join or accept private voice chats with each other (player-only chats end when she comes into play); they can still talk privately with the storyteller, and neighbour messages and the public chat stay open. The storyteller switches it with "Allow private chats" / "Block private chats" on the Matron's token, and players see a short notice. (#349)
- Self-hosting: a supported one-box Docker Compose stack in `deploy/compose/` (Postgres 17, the game server serving the app, Caddy with automatic HTTPS, and LiveKit voice and video as an optional `voice` profile with TURN over TLS on 443), a commented `.env.example` and a quick-start README; the new all-in-one image (`deploy/Dockerfile`, to be published as `ghcr.io/mittonface/townsquare`) builds the app and the server together. CI starts the stack and runs the smoke suite against it, and the smoke suite follows the current session indicator again (#325)
- Versioned releases: each release merged to main is tagged `vYYYY.MM.DD-HHMM` (after its release/YYYY-MM-DD-HHMM branch) with a GitHub Release holding its changelog section, and the all-in-one self-host image is published to GHCR as `ghcr.io/mittonface/townsquare` with that tag and `latest`, for linux/amd64 and linux/arm64. `npm run changelog:release` on a release branch now writes a `### Version ...` section for the release. Production still deploys its own image from ECR (#324)
- Self-hosting: the server has an explicit TLS mode, `TLS=on` (with `TLS_CERT`/`TLS_KEY`) or `TLS=off` for plain HTTP behind a TLS-terminating proxy that keeps `Secure` cookies and every production rule, and refuses to start without one outside development; the hard-coded clocktower.live certificate path is gone, the default allowed origin is `localhost` only, and the server logs a configuration summary at start. With the new opt-in `STATIC_DIR` it also serves the built app on the same origin, with an SPA fallback, production's cache headers and the same security headers as CloudFront. Production is unchanged (#320, #323)

### December 2026 releases (before tagged versions)
- The storyteller's actions have moved from Settings to the cog menu, so Settings holds only settings: New Game has Copy Player Link, Send Characters (with the Gardener), End Game: Good Wins / Evil Wins (New Game once a game has ended) and Storytellers (the co-storytellers, in a window of their own); During Game has Lower All Hands and the Secret Vote, Voting Twice and Cameras switches, each showing ON or OFF; App has Reference Sheet, Game State JSON, the Discord and Source Code links. They have no keys by default, and any of them can be given one in Settings > Shortcuts. The session id and delay are no longer repeated in Settings: the wifi icon's Session panel shows them, and its Copy player link stays. (#332)
- The source-code links, link-preview (og) tags, README link and package metadata now point at this project (mittonface/townsquare and https://play.ottawaplaysbotc.com) instead of the upstream projects; the leftover GitHub Pages CNAME and upstream funding file are removed. A build can override them with VITE_SOURCE_URL, VITE_COMMUNITY_URL and VITE_SITE_URL. (#322)
- Private microphone and camera setup: the first time you join a game as a speaker, a Microphone and Camera Setup screen opens before voice starts, where you can pick your microphone, camera and (in Chrome and Edge) speakers, watch a level meter, hear yourself back, preview your camera and play a test sound, with nobody else able to see or hear any of it. Then choose Join with mic on, Join muted or Skip (which joins muted); it is remembered in this browser and only shows again if the device you chose there is gone. Open it any time from App Settings' Chat tab ("Microphone or Camera problems? Run the Setup"); in a game your live mic and camera carry on as they are, and new devices apply only when you press Apply, switching in place without leaving voice (your mute and push to talk stay as they were). The Chat tab also has Microphone and Camera dropdowns that switch at once. A device you unplug falls back to the system default, and voice goes back to it when you plug it in again. On iPhone and iPad, previewing a different camera pauses your live one until you close the setup. (#308)
- Enhanced Noise Suppression: a new switch in App Settings' Chat tab, next to Noise Suppression, runs RNNoise on your microphone for stronger suppression of keyboards, fans and background chatter than the browser's own. It is off by default, saved in this browser and applied live without leaving voice, and its files (about 220 KB) are downloaded only when you turn it on. While it is on, the browser's Noise Suppression is switched off so your voice isn't suppressed twice; if it can't start in your browser, it says so and the browser's stays on. (#304)
- Push to talk: turn on Push To Talk in App Settings' Chat tab (saved in this browser) and your microphone sends only while you hold [.] (the "Mute Mic / Push-to-Talk" shortcut, which you can rebind in the Shortcuts tab), or press and hold the mic button at the top right; on phones and touch screens a large Hold to talk button appears. The mic button lights up while you're talking, letting go keeps the mic open for a moment so your last word isn't cut off, and switching windows or tabs mutes you at once. Deafened, holding does nothing. Others just see you as muted while you're not talking, and turning push to talk off returns your mic to how you had it. With an open mic, [.] still toggles mute. (#303)
- When two neighbours text each other privately, everyone at the table now sees a small envelope fly from the sender's seat to the recipient's, by day and by night: small, medium or large by the message's length (up to 40 characters, up to 160, longer), never its text. Messages to or from the storyteller and the spectator room never show one. With Show Animations off or reduced motion, a faint envelope shows at both seats instead (#333)
- Set your pronouns in your account (Settings > User, or Change Pronouns on your own seat) and everyone sees them under your name on your seat, on camera tiles, in the storyteller and places lists and after your name in chat, updated as you change them; the storyteller's Change Pronouns now only notes an empty seat's (#307)
- Google Analytics is removed: the page no longer loads gtag, and the CSP no longer allows googletagmanager.com. (#319)
- Keyboard shortcuts come from one keymap shared by the key handler and the cog menu's key badges, ready for customizable keys. Shortcuts no longer fire while a modal is open or with Shift or Alt held: Escape (not Q or V again) closes Settings and Vote History. (#309)
- Accounts have pronouns: `PATCH /api/me` takes `{ pronouns }` (free text up to 40 characters, checked like display names; empty clears them) alongside or instead of the display name, the account export includes them (version 4), and they follow the person into every live game at once, where a spectator's are seen only by storytellers. A seat's own pronouns are now only the storyteller's note for an empty seat: nobody sets pronouns on an occupied seat, which shows its player's account pronouns, and a note no longer carries over to whoever claims the seat next. The settings field and showing them under names come in the next change (#307)
- Settings is now App Settings, with tabs along the bottom: General (sizes as sliders, background, animations, sound, art, panel layout), User (your account), Chat (microphone, listening and camera), Game (tutorial steps, night order, and the live game's controls), Shortcuts (the keys you have now) and Advanced (mock assignments and help). Every setting keeps its saved value. (#309)
- The wifi icon beside the cog now opens a session panel instead of leaving the game: the session id (with copy buttons for it and the player link), the connection and ping, and who is in the game (storytellers, players with their seats, connected or offline; storytellers also see spectators), with Leave session at the bottom (#312)
- Cameras work in production: the site's Permissions-Policy header now allows the camera for this origin when voice is enabled, as it already did for the microphone; before, browsers refused the camera (#310)
- Keyboard shortcuts can be changed: App Settings → Shortcuts lists every action in two columns with its key and a + to give it a new one (Escape cancels; a key another action has offers Swap, Replace or Cancel), and Reset All Shortcuts puts the defaults back. New keys: D deafens, . mutes your mic, , turns your camera on or off, / opens the Shortcuts tab, a player's 1–3 accept their chat requests (oldest first), and Space votes (or, for a storyteller, marks the nominee) while a nomination is open. Enter's overlay shows the envelope for a text message wherever the chat rules allow one, even with nobody to invite to voice. (#309)
- Set how loud each other person's voice plays for you, from 0% to 200%, with a quick per-person mute: in the seat menu of every occupied seat, and with a speaker button on the storytellers' camera tiles and in the focus view. Only your own playback changes; the setting stays in this browser for your account (never sent to the game server or LiveKit, never visible to others), survives reloads, place changes and new games, and deafen still silences everyone. Remote voices now play through one Web Audio context, which is what lets volumes go above 100% (on iOS too) (#306)
- Microphone settings in App Settings' Chat tab: Audio Gain (0 to 200 %), Auto Gain Control, Noise Suppression and Echo Cancellation. They are saved in this browser, change your live microphone without leaving voice, and say so when your browser keeps a setting as it was. (#304, #305)
- At night nobody but a storyteller sees anyone else's microphone status: other people's mic-off icons and speaking rings are hidden on seats, camera tiles, the focus view and the storyteller bar until dawn (your own stay), so a player the storyteller takes into a private chat looks no different from one left in the town square; the voice client also keeps the last known mic-off flag for someone still in its lists whose microphone it stops receiving, instead of clearing it (#303)
- The character ability tooltip no longer shows beside an open token menu; it comes back on hover once the menu closes. (#298)
- The vote panel is a compact dark panel headed by the votes needed ("4 votes to tie, 5 to execute"), with who is on the block today and, once the vote is locked, what it did to the block; players and spectators see it too (totals only, hidden after a secret vote that day), the storyteller's controls sit in two rows of paired buttons, and the vote history marks who was on the block at the end of each day (#297)
- A storyteller who leaves the game is no longer announced as one: the "is now a storyteller" notice clears when they go, so it can't name them if they come back as a spectator or player (#294)
- Raising your hand during a nomination now votes: Space, the menu's Raise Hand, the seat menu and the sandbox bots' hand buttons set your vote (hand up votes, hand down doesn't) under the usual rules (locked and used ghost votes can't change), the hand on your seat always matches your vote, a secret vote shows your hand only to you and the storytellers, and every hand starts down when a nomination opens (#291)
- Clicking a seat's token now opens a small token menu beside it: Change Character, Change Alignment and, for the storyteller, Nominate Self. With a token's menu open, the storyteller clicks another seat's token to have the first seat nominate the second; players just switch menus. Same token, Escape or a click elsewhere closes it, and it works by keyboard (#290)
- Buttons draw as one clean rounded shape: the fill and gloss are no longer clipped to a square-ended band that left darker caps at the rounded ends of padded buttons such as the landing page's Host a new game (#287)
- A session id can be used again once its game has ended: hosting it starts a fresh game under the same id (nothing carried over; the old game's history stays its own), while a stale link or a reconnect to the ended game still says it has ended, and a live id can never be taken over. (#281)
- The right-edge tabs (Characters, First Night, Other Nights) and the C and O keys cycle through closed, names only, full text and closed again; a tab always opens names only, and its tooltip says what the next click does (#280)
- Settings has Camera Size and Token Size steppers next to Zoom, so each player can scale the seat cards and the character tokens on their own (remembered per browser), and the night-order numbers on the tokens are now small badges on the token's upper edge that scale with it (#279)
- Storytellers can raise their hand too: Space or the menu's Raise Hand shows a hand on their camera tile for everyone, and Lower All Hands lowers it (#277)
- The cog menu's panel is no longer left drawn sideways at the right edge after it is closed: it is hidden once turned away, and the page can no longer be scrolled sideways by it. (#273)
- Game websocket traffic is measured and a database outage no longer floods the logs: a new `bytes_outgoing` metric counts the bytes the server sends over game sockets by message type, and a failed session save is logged once a minute with the number of failures since, instead of once per change; `session_write_failures` still counts every failure. (#257, #258)
- Show Town Square (T, or the menu's During Game row) works for everyone: it hides the storyteller's grimoire, or a player's own guesses and notes, and shows a card with the players, the living and the setup's Townsfolk, Outsiders, Minions and Demons; T again, the card's button or Escape returns. Only your own view changes (#243)
- The Edition, Roles, Role and Reminder modals work from the keyboard: editions, scripts, characters and reminders can be reached with Tab and chosen with Enter or Space, the buttons (custom-script options, shuffle, pass out, tabs, alignment) are real buttons, the characters' plus and minus controls and the "Allow duplicate characters" box are reachable, all with a visible focus outline, and Escape closes the role and reminder modals even while typing in their search field (#247)
- A player's seat card (camera, avatar or initial) dims slightly while they're in a private chat or a public room, and returns to normal when they come back to the town square. At night a player talking with the storyteller doesn't dim for other players, so it never shows who is with the storyteller (#246)
- Sandbox games in the app: accounts allowed to (`SANDBOX_ACCOUNTS`) get "Host a sandbox game" on the landing page, and its storyteller a BOTS tab at the left edge to add bots (seated, if asked), drive each one (sit or leave a seat, vote yes or no, raise or lower a hand, nominate, chat publicly, to the storyteller or to a neighbour, enter a room, ask the storyteller for a private chat, accept or decline an invite, leave a chat, disconnect and reconnect, remove) and all of them at once (seat all, hands up or down, everyone yes or no, half and half, random votes). The eye on a bot shows the game exactly as that bot sees it, under a banner with a way back; meanwhile the page acts as that bot, so anything a player can do can be tried (#248)
- Sandbox games for testing gameplay (server and engine): an allow-listed account (`SANDBOX_ACCOUNTS`; everyone in development) can create a session as a sandbox, whose storyteller adds up to 20 bots (players with names and built-in avatars, driven by the server through the same engine commands a player sends) and can receive any bot's exact view. Every sandbox action, and "view as", is refused outside sandbox games, for anyone but an allow-listed storyteller, and for real members; the view-as check runs again on every view sent. Sandbox games stay out of game history, chat history and analytics; empty ones still close. Production takes the allow-list from the `SANDBOX_ACCOUNTS` GitHub secret through Terraform into Secrets Manager (#248)
- Storytellers can set a countdown timer (Set Timer in the menu: presets or minutes and seconds, and cancel); everyone sees it above the status block, counted on the server's clock so every player, spectator and late joiner agrees, and at zero everyone sees "Time's up!" and hears a bell (unless sounds are muted; the pulse respects reduced motion) (#245)
- Storytellers can Recall to Town Square (During Game, key R): everyone in a private chat or public room, spectators listening there included, hears the notification sound and is asked to come back, with a button to go back now. Nobody is moved, and players already in the town square aren't told anything, so a recall never shows who is talking with the storyteller at night. The row is greyed when nobody is away (#244)
- Reveal Grimoire: at the end of the game the storyteller picks who won (Good or Evil) on a new screen; players' own guessed tokens and notes are cleared and everyone is shown the result, then the storyteller reveals each player's character to everyone one by one (click its token) or all at once (Reveal All). Characters reach players only once revealed, and a new game hides them again (#242)
- Gather Your Players (New Game, key 1) sets up the seats in one place: Add Seat, Shuffle Seats, Clear Empty (removes every seat nobody has claimed) and Clear All (after a confirmation), with a "2 Select an Edition" button for the next step and a "Show App Tutorial Steps" checkbox this browser remembers. The seat stepper, Randomize and Remove All are no longer in Settings (#241)
- The cog menu is redesigned: three tabs along the bottom (New Game, During Game, App), each a titled list whose rows show their keyboard key (or an icon), with rows that can't be used just now greyed out. New keys: 1 Gather Your Players, 2 Select Edition, 4 Add NPCs, 5 Select Characters, G Reveal Grimoire, L Leave Game, T Show Town Square, N day/night, C Character Sheet, O Night Order Sheet, V Vote History, R Recall to Town Square, Z Set Timer, Q Settings (Enter, Space and Backspace are unchanged). The old A (add a seat), E (edition), S (day/night), R (reference sheet) and G (hide the grimoire) keys are gone. Everything else the menu held (seats, cameras, secret vote, ending the game, co-storytellers, layout and display options, help) is in the new Settings window (Q). Leave Game ends the game only for whoever clicks it (#240)
- The landing page loads faster: the game screens and dialogs download only when a game opens (the first load drops from 648 kB to 459 kB of JavaScript and from 246 kB to 9 kB of CSS), and the fonts ship as small woff2 files only (#169)
- The menu, the seats and the vote work from the keyboard: menu entries, tabs, the seat stepper and zoom, the vote's buttons and its speed controls are real buttons, a seat's name opens its menu (Escape closes it, and focus returns to the name), and the shroud, life token, character token, reminders, ghost and two-vote markers and the swap/move/nominate targets can be reached with Tab and pressed with Enter or Space, all with a visible focus outline; Space on a focused button no longer also raises your hand. End-to-end tests find things by `data-test` hooks instead of layout classes (#169)
- `npm run typecheck` (and CI) now also type-checks the components and their templates with `vue-tsc`, so a renamed engine or view field fails the build instead of the game; `src/utils` is TypeScript, a few small components use `<script lang="ts">`, and ESLint parses `lang="ts"` components (#169)
- Development: linting moved to ESLint 10 with a flat config (`eslint.config.js`), with eslint-plugin-vue 10 and typescript-eslint 8; this drops the old glob 7 from the dependency tree and clears its Dependabot security alert (dev-only). No change for players (#212)
- Deploys check the live site after every release with power on (the site, the server's health and the accounts API), report a failure reading Terraform's outputs instead of summarising partial ones, pin third-party GitHub Actions by commit, and verify the RDS certificate bundle's checksum when building the server image (#174)
- Dialogs are easier to use with a keyboard or screen reader: each is announced by its heading as a modal dialog, its close and maximise controls are labelled buttons, focus moves into it when it opens, stays inside on Tab and returns where it was when it closes; the text chat now has a single thread model (#169)
- One problem now gives one message: a failed join or share link is explained on the landing page only (which stays up until the first attempt has failed, instead of flashing an empty grimoire), and a toast appears only when a game that was open ends or the server goes offline during one. The error wording lives in one table (#167)
- Engine cleanup: shared helpers for member kinds, night, storytellers in a conversation, Travellers and seat resets in `state.ts` instead of copies per slice; `apply()` takes its untrusted command as `unknown`; the engine README and design doc match the code again; and the leak tests check every intermediate state and members joining mid-game (#163)
- Server cleanup: failed chat-history records and failed LiveKit removals and camera changes are now counted in metrics (the hub called counters the server never defined), the close codes come from the engine protocol only, and the slowest server tests use injected clocks instead of real waits (#160)
- Display name and avatar changes are limited per account (20, then 20 an hour), since each one reaches every live game the account is in; and an avatar upload is read in full (within 30 seconds) before it takes one of the server's two image-processing slots, so slow uploads can no longer make everyone else's fail with "Server busy" (#159)
- The live game server builds everyone's view about 6 times faster: it no longer deep-copies the game for each view it is about to send, works out each member's place and camera rules once per change instead of once per viewer, and only re-checks chat senders when someone joins, leaves or changes role (#158)
- A live game takes at most 50 spectators; one more is told the game has as many spectators as it can take, while spectators already in it come back as usual (#158)
- The live game server sends each person a new view only when something they can see has changed (a storyteller's grimoire edit or a private message no longer goes out ~40 times), holds views back from a connection that has fallen behind and then sends only the latest, drops connections that stop reading, and allows at most 5 open connections per account (#158)
- Live sessions are written to the database far less often: writes are coalesced (one in flight and one queued per session, at most 4 a second), so a burst of 300 chat messages is one write instead of 301 and a slow database no longer queues a copy of the game per change; database connections and statements now time out instead of hanging (#157)
- Writing a finished game to history takes 7 database statements instead of about 200, and deleting an account finds its chat threads by index instead of scanning every message ever sent, and no longer looks the account up in every stored game twice (#157)
- Development: removed two unused dev dependencies (copyfiles, rimraf) and updated or pinned the tools' nested dependencies (lodash, minimatch, brace-expansion, picomatch, flatted, postcss-selector-parser, glob) past their published security fixes. No change for players (#209)
- Icons now come from Font Awesome 7 (was 5), so some look a little different (the settings gear, the hands, the menu tabs and others are redrawn); they keep their sizes and places (#207)
- Development: the app builds with Vite 8 and its tests run on Vitest 5 (with coverage), which also clears the Dependabot security alerts for Vitest's mock server and worker pool (dev-only). No change for players (#206)
- When everyone else leaves your private chat you stay in it, alone, until you leave (the leave icon or Backspace), and can invite people back; a chat ends only once nobody is in it (at nightfall player-only chats still end). The focus view now shows in a private chat or public room even when you're alone there, with just your own camera or avatar (#188)
- Pull requests are faster to merge: each one adds a changelog fragment under `changes/` instead of editing `CHANGELOG.md` (so merges no longer conflict with every other open pull request; `npm run changelog:release` folds them into "Unreleased" when cutting a release, changes/README.md), CI runs once on the pull request and again on `develop`/`main` after merging as the integration check, and CI caches Playwright browsers, PostgreSQL packages, Docker layers and Terraform providers; the Terraform plan job checks formatting and validity before it takes AWS credentials (#173)
- The seats on the town square are now always on a true circle, never an oval: its radius is the smaller of the space between the edge tabs and the height, centred in that space, on every screen size including phones. The cards still shrink as seats are added, now so that neighbouring cards never overlap whatever the screen size (5 to 20 seats), and the card size follows the circle instead of the window (#148)
- Code scanning (CodeQL) alerts are fixed at the cause: the live-session error log keeps server text out of the format string, the voice-token reply is matched to its waiter without indexing by the server-supplied id, and the CSP and smoke tests read inline scripts without case-sensitive regexes
- Engine fixes (#162): a storyteller who steps down or is removed while in a public room goes back to the town square instead of staying there unseen; importing a game forgets players' notebook guesses about seats that are gone or now someone else's; clearing the seats or starting a new game during a vote stops the vote clock; and ids such as `constructor` no longer make building a view fail
- At night players no longer see who the storyteller is talking to: the Chats panel shows a storyteller's private chat with only the storytellers in it, and everyone else, including a player waiting for the storyteller, looks as if they were in the town square, in everything the server sends them. Players in the chat, the storytellers and spectators see it as before, and by day everyone sees every chat again. Someone in your voice lists you can't actually hear is never shown speaking (#164)
- Fixed a way for players to tell where a hidden spectator went: a spectator's old listener id could vanish from the camera lists in the same update as their new one appeared (at daybreak, or when cameras were switched on), so players in two places comparing their browsers' lists could link the two. Old ids are now dropped by a timer on the server, in an update that changes nothing else (#161)
- Live games do less work on every update: a chat message, vote or other change that doesn't affect who hears or sees whom no longer sends voice permissions to LiveKit (it did once per update for every player), and the seats share whole-game answers (night order numbers, who can be invited, the places list) instead of each working them out. Fixed undeafening while voice was reconnecting turning the microphone back on before the reconnect finished, a camera retry that could still fire after leaving voice, and the seat cards not resizing when a phone or tablet was rotated (#168)
- Fixed the End Game and New Game menu items showing no icon. The app now loads only the icons it uses instead of every free Font Awesome icon, which cuts its main script from about 1.68 MB to 0.61 MB (584 kB to 188 kB compressed), so it loads faster (#165)
- Fixed pressing J in a live game asking whether to leave it: the H and J shortcuts (host and join, from before the landing page) are gone, and Space no longer raises your hand while you type in a field. [A] always adds an empty seat. The app no longer starts the offline grimoire behind the landing page, so it stops loading, saving or running a vote timer for a game nobody can reach, and the menu loses its offline-only items (Host, Join, Add Named Seat, and End Game in the Grimoire tab) (#166)
- Fixed the game server's hourly cleanup never running when deploys come more often than hourly (#156): expired sign-ins, login throttling, unused known devices and the names of games ended over 7 days ago (which could never be used again) now also go a minute after the server starts. The server's background jobs (heartbeat, sign-in check, hourly cleanup, game and voice sweeps) run on one scheduler that never runs a job twice at once, logs failures and reports each job's duration in /metrics, and shutting down waits for a job in progress. The vote clock runs on the server's injected clock, so its tests no longer wait in real time
- Fixed races in live sessions' lifecycle (#155): two joins creating the same new game at once (a double click, two tabs, a reconnect while it was being created) now join one game instead of splitting it in two; a session that closed while an account deletion was working through it is no longer written back; and a deploy no longer loses changes made right after it. The old server now writes each game once (instead of twice per member) and waits for that write before telling browsers to reconnect, a server whose players are connected to it keeps its game over a write from another, and shutting down waits for sessions being closed, sweeps and account checks before closing the database
- Fixed one bug in a live game taking the whole game server down, and every other game with it (#154): an error while handling a message, a disconnect, an account change or a voice webhook, or in the vote clock, the storyteller grace timer or a voice timer, is now logged and counted (`internal_errors` in /metrics) and closes only the socket concerned (its browser reconnects) or stops that timer. Anything that still slips past is logged with its stack before the server exits
- Production's `idle` power mode no longer keeps the load balancer: like `off`, it removes it (and the game server's ECS service), and the site shows the "town square is closed" page for live games, so idle costs about USD 5 a month instead of 35. Coming back `on` from idle takes a few minutes longer (the load balancer is created again). infra/README.md also lists LiveKit instance sizes to choose from once real games show how much CPU cameras use (#172)
- Production infrastructure no longer keeps secrets in the Terraform state: the database password, the metrics token and the LiveKit API secret are generated for one run and written straight to RDS and Secrets Manager (write-only arguments), so releasing this sets new ones (the deploy restarts the game server and LiveKit with them). Pull request plans no longer take the state lock, and the plan role (bootstrap stack, updated by hand after this release) can no longer write the lock file, read secret values, other buckets' files or logs (#170; infra/README.md, "Secrets")
- Infrastructure plans no longer show a change to the database's parameter group (`rds.force_ssl`) every time: it is stated the way AWS reports it, with no effect on the database (#171)
- Seats are now upright square portrait cards on an oval that fills the space between the edge tabs (#148). A player's camera fills their card. With the camera off or hidden at night, the card shows their avatar (by default the first letter of their name); only an empty seat shows a chair, which a player clicks to sit ("Seat N", with "Click to claim"). The character token overlaps the card on the side facing the centre (the inner corner for diagonal seats), and reminders gather next to it, further in. The name sits in a dark box above the card for seats in the top half and below it elsewhere, with a sign when the microphone is muted. The cards stay upright and get smaller as seats are added, up to 20. This replaces the separate camera card above the token. Invite bubbles and the envelope now show over the card, and dead players' cards are greyed out
- A new grimoire layout: tabs down the left edge (VOICE, TEXT, NPCS, BLUFFS) open one panel at a time beside them, under the storytellers' cameras, which move to the top-left corner (stacked if there are several, showing their avatar while the camera is off; the invite bubble still appears on them). The text chat moves from the right edge into the TEXT tab, and the Demon Bluffs (a player's "Other Characters") and NPC boxes into their own tabs; the NPCS tab shows each NPC's ability, and storytellers add NPCs from there. Any left panel can pop out into a floating window: drag it by its title bar (or move it with the arrow keys there, Shift+arrows to resize), resize it from the corner, dock it back or close it; several can float at once, the one you touch comes to the front, and they always stay on screen. Tabs down the right edge open parchment panels: CHARACTERS (the script by team) and, for storytellers, FIRST NIGHT and OTHER NIGHTS (players and spectators can show them with "Show Night Order Tabs" in the Grimoire settings), each compact (icon and name) or expanded (with abilities or the night reminders; storytellers tick off whom they woke). A status block in the bottom-right corner shows the phase (in between games, day or night N), how many players are alive and the connection, and the top right now reads speaker, microphone, camera, then the connection icon with the number of people connected (you included). Which panels are open, compact or expanded, and where floating windows are, is remembered by this browser ("Reset Panel Layout" in the settings puts it back). Keyboard shortcuts never fire while you type in a panel or window. On a phone or a window held upright the panels open as a sheet below the circle, one at a time, and nothing floats
- Custom avatars: in your account settings, pick one of 8 built-in avatars (original art) or upload your own picture (PNG, JPEG, GIF or WebP up to 2 MB), with a preview, or remove it. The server checks the image by decoding it, crops it square (at most 512 px), strips its metadata and keeps a GIF's or WebP's animation (within limits on frames, length and size); people who ask their system for reduced motion see the first frame. Everyone in your live games gets a change at once, day or night, except that spectators' avatars never reach players. "Download my data" includes your avatar and deleting your account deletes it. Production keeps uploads in a private S3 bucket served from the site's own address (infra/README.md, "Avatars"). Showing avatars on the seat cards and storyteller tiles when a camera is off comes with the new seat cards (#148)
- A new landing page: opening the app signed out shows only a sign in / create an account form; signed in, it shows "Enter a session id" with Join (a bare id or a pasted share link both work) and "Host a new game". A game that doesn't exist or has ended is explained on the page instead of waiting for a storyteller, and a share link opened signed out signs you in and then lands you in that game. The offline grimoire can no longer be reached from the start page (its keyboard shortcuts are off there too), and a new live game always starts blank: it is no longer filled from a game saved offline, and such a saved game is dropped
- A live game now ends by itself once nobody (players, storytellers or spectators) has been connected to it for 10 minutes (`SESSION_TTL`, was 24 hours). Anyone reconnecting within the 10 minutes keeps it going, and a server restart never ends a game before everyone has had a couple of minutes to come back. Once it has ended, its link and name say "This session has ended" instead of starting an empty game, its voice room is closed, and finished games stay in history (a game still in progress records no result). The name can be used again after 7 days
- Fixed a camera card sometimes staying frozen on its first frame although it was on screen: the app now chooses each camera's quality itself (small for the cards, large in the focus view) instead of leaving it to LiveKit's visibility detection, which could pause a visible card for good
- Focus view for cameras: in a private chat, the pictures of everyone in it, yours included, move to the centre, large and side by side. Each has its name and its token in the corner, and the town square stays visible, dimmed, behind. The pictures grow out of their tokens on the way in and shrink back on the way out (no animation if you've asked your system for reduced motion). In a public room up to six people are shown large in a grid; the rest stay on their cards. Nothing changes for the people left in the town square
- Camera button and video in live games: a camera button sits next to the microphone and speaker toggles (off until you turn it on; the browser asks for the camera the first time, and your choice is kept when you reload). While it's on, your picture shows on a card by your token, with your name and a sign when your microphone is muted. Seats near the top of the circle show the card under the name. The storytellers' pictures are in tiles down the right edge. The tiles are always there in a live game, with a placeholder while a camera is off. At night the cards go dark and the button waits, and your camera comes back by itself in the morning or in a storyteller's private chat. Storytellers can turn every camera off ("Cameras" in the Live Session menu) or one player's ("Turn Camera Off" in their seat's menu)
- Players can ask the storyteller for a private chat at any time, at night too: in invite mode (Enter, or "Request Private Chat") a speech bubble appears on each storyteller's tile, and clicking it sends the request. Players still can't invite each other at night
- Cameras in live games, engine, server and media (the camera button and video tiles come next): by day everyone sees every camera that is on, wherever they are (a private chat keeps its voices private, not its faces); at night all video stops except between the people in a storyteller's private chat; spectators can watch but never show a camera. Storytellers can turn every camera off, or one player's (`setCamerasOff`, `setCameraBlocked`). The server enforces who may show a camera through each person's LiveKit permissions, taking it away at nightfall or when switched off, so a modified browser can't stay visible. Each browser gives its microphone and its camera their own audiences, sends its camera in three sizes (simulcast) and receives only the size it shows
- Text chat panel in live games: a text chat box at the right edge, open from the start on a computer (the "Chat" tab, with a count of unread messages, collapses it, and the app remembers that for the session), with your conversations: Public, your thread with the Storyteller, and one with each player in the seat next to yours (living or dead), always there day and night, even before anyone has written. Storytellers see every thread, including all private messages and the spectators' room, and can remove a message (everyone sees that it was removed). Spectators read the public chat but can't write there, and talk in their own Spectators room, which players never see. Each thread shows its unread count. Enter sends, Shift+Enter starts a new line, and messages are plain text up to 500 characters. In invite mode (Enter) an envelope appears above the tokens of the players you may message; clicking it opens that conversation. On a phone held upright the panel starts closed, opens below the circle and closes the voice panel, since only one fits. The closed settings menu no longer blocks clicks along the right edge below it
- Production's LiveKit server moves from a t4g.small to a c7g.large (2 full vCPUs, about USD 53 a month while on instead of 13), so it can forward cameras: the video load check in `spikes/livekit/RESULTS.md` put 15 players' cameras beyond what a t4g.small sustains (infra/README.md, "Voice (LiveKit)")
- Deploys check voice after going live: with the smoke tests on, a Voice smoke test job logs in as a dedicated test account, asks the game server for a voice token and connects to LiveKit with it, failing the deploy summary if any step breaks. It is skipped when the backend is idle or off (infra/README.md, step 8)
- Inviting to a private voice chat from the keyboard: press Enter (or "Request Private Chat" in the Chats panel) and a speech-bubble button appears above every other player's token; click it to invite them. Enter again, Escape or a click elsewhere stops. Invites show in a "Chat Requests" list at the top of the Chats panel instead of cards: the inviter's name, a number for the order received (1 is the first still waiting), a check to accept and a cross to reject. Backspace leaves your private chat or public room and returns you to the town square. Enter and Backspace do nothing while you type in a field, hold a modifier key or have a window open. At night only storytellers can invite, and spectators can't. The old people-picker list is gone
- Chats panel and public rooms in live games: a "Voice" tab at the left edge opens the Chats panel, which lists the private chats with who is in each (your name highlighted, and a leave button by the header while you're away from the town square), then five public rooms anyone can walk into by day with one click and no invite: Potion Shop, Tower, Cathedral, Campfire and Riverside, each with who is in it. You hear the people in the same room. "Request Private Chat" starts a private chat as before. At nightfall the rooms close and everyone in them goes back to the town square. Storytellers in a room are listed and talk there like anyone else. Spectators can listen in a room but can't speak there, and nobody but the storytellers sees them
- Joining a live game now joins voice: there is no "Join voice chat" button. Voice starts with the click that hosts or joins the game (or, after opening a share link, your next click, such as claiming a seat). If the microphone is refused you can still listen and play. If voice stops (your role changed, you joined elsewhere, you were away too long) the voice controls say why and offer to rejoin
- Voice quick toggles: a microphone and a speaker button at the top right, next to the settings cog, whenever live voice is available. The microphone mutes and unmutes you. The speaker silences everyone else for you only (nobody else hears any difference) and also mutes your microphone; you can unmute while staying silenced, and turning the speaker back on restores your microphone as it was. Both are keyboard accessible and stay as you set them across reconnects. The old mute button in the bottom-right voice controls is gone
- Production can host voice chat itself: a LiveKit server on its own small instance (livekit.ottawaplaysbotc.com, with TURN on turn.ottawaplaysbotc.com for strict networks), switched on and off with the backend's power modes, so voice chat works in live games on play.ottawaplaysbotc.com (infra/README.md, "Voice (LiveKit)")
- Private chats in live games: the new speech-bubble button (bottom right, above voice) opens the "Voice & places" panel, listing the town square and every private chat with who is in it, with yours highlighted. "Start private chat" lets you pick people from a list or by clicking their seats (or use "Invite to private chat" in a seat's menu); they accept or decline. Anyone in a chat can invite more people, players ask to join a chat and any one member lets them in, and "Back to the square" leaves. Storytellers enter any chat without asking, and see where the spectators are listening; spectators listen in unseen. A badge and toasts tell you about invites and join requests, seats show who is away in a chat, the voice controls show where you are (and so who you hear), and at nightfall players are told their chat ended. The panel opens beside the circle, or below it on a phone held upright, and moves the grimoire aside rather than covering it
- Text chat in live games, engine and server (the chat panel comes next): a public chat everyone reads and players and storytellers write in; private messages between players in adjacent seats (living or dead; an empty seat in between means no partner), which stay readable after seats move but need the players to be neighbours to continue; a thread between each player and the storytellers; and a spectator room players never see. Storytellers read every thread and can remove a message (it shows as removed). Chat works day and night, private messages are never revealed, messages are plain text up to 500 characters, each member can send 8 at once and then one every 2 seconds, and each thread keeps its newest 200. The server records every message in game history; "Download my data" includes the messages you sent, and deleting your account keeps them as "Deleted player"
- When live games are offline (the game server is switched off between game nights), the app says "Live games are offline right now; the offline grimoire still works" instead of offering sign-in or hosting, and a live game keeps retrying until the server is back. The offline grimoire works as always
- Operators can switch production's backend between on, idle and off from the new Power workflow to save money between game nights; deploys keep the chosen mode (infra/README.md, "Power modes")
- Quick empty seats: the Players tab has a "- N +" seat stepper. "+" adds an empty, unnamed seat and "-" removes the last empty one, with no names to type and no confirmation; in a live game [A] adds an empty seat too. Players see "Empty seat" and take one with a click on its chair ("Sit here"), after which it shows their account's display name; "Leave Seat" in their seat's menu gets up again. Removing a seat someone sits in now says so and unseats them (they stay in the game). The offline grimoire still has "Add Named Seat [A]" for typing names
- Voice chat in live games: press the microphone button in the bottom-right corner to join (your browser asks for the microphone only then), mute or leave, and see a ring on the seats of the people talking. You hear the people in the same place as you: the town square, or your private conversation, whose privacy LiveKit enforces from each speaker's own permissions. Spectators listen without being shown to players. Needs a LiveKit server (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`); without one the button doesn't appear
- Co-storytellers: a storyteller can invite a player (from their seat's menu) or a spectator (the new Storytellers tab) to be a co-storyteller; they accept or decline in the app, and a player who accepts leaves their seat. The Storytellers tab lists the storytellers, with "Remove" for the others and "Step down" for yourself. If no storyteller is connected for 5 minutes (`STORYTELLER_GRACE_MS`), anyone in the session can claim the role; the first claim wins and everyone is told who claimed it
- The offline grimoire has "End Game: Good/Evil Wins" and "New Game" in the Grimoire menu too, and the result shows in the town info. Nothing is recorded, as there is no server
- Storytellers can end a live game from the menu (End Game: Good or Evil Wins) and everyone sees the result; "New Game" then starts the next one. The server records each finished game (players, characters, votes) in its database; nothing about it is shown to players yet
- Player accounts: sign in (or create an account with an email, password and display name) to host or join a live game. A share link asks you to sign in, then joins. Your name in live games is your account's display name; change it in your account settings, even mid-game, and everyone sees it at once. Signing out leaves the live game, and changing your password signs out your other devices. The offline grimoire still works without an account
- Your data: "Download my data" in your account settings saves everything the server holds about you (your account, where you're signed in and the games you played) as a JSON file, and "Delete account" (type your email and password to confirm) deletes your account for good: you leave your live games, your past games are kept for the other players as "Deleted player", and the email can be used again. Operators can do the same with `node server/admin.js delete-account <email>`
- Live games now need the server's database (`DATABASE_URL`); without one the app says they are unavailable. The app talks to the game server on its own origin (Vite proxies `/api` and `/v2` in development); `VITE_WS_URL` still overrides the WebSocket address
- Rebuilt the game on a shared game engine that runs in the browser for your own grimoire and on the server for live games. The server now holds the live game: each player's browser receives only what that player may see, so other players' characters, reminders, bluffs and the vote history never reach them
- Live sessions reconnect by themselves: a dropped connection is retried (the session icon shows that it is reconnecting), and reloading the page, as the storyteller or as a player, rejoins the same game with every seat, character and vote intact. Players who open a link before the storyteller has started the session wait until it starts
- The vote clock runs on the server, so every player sees the same vote even if the storyteller's browser is slow or reloads mid-vote
- "Secret Vote" now keeps votes secret on the wire too: during a secret vote each player's browser receives only their own hand, not just a hidden display, and the storyteller sees everyone's
- Seats no longer need names: a claimed seat shows its player's name, and the name the storyteller types when adding a seat is only a label for an empty seat. The self-naming setting and renaming an occupied seat are removed: names will come from player accounts
- Storytellers can end a game and record the winner, and the next game can then be started
- Each player's grimoire notes (characters, alignments and reminders they put on other seats, and their "other characters") are kept in a private notebook that only they can see, and survive reloads. "Clear All" clears them
- The storyteller can free a claimed seat ("Empty Seat" in the seat menu) without removing the player from the session
- New game state format for import and export (Game State JSON): script, Fabled/Loric, seats and grimoire in one object, imported in a single step. Exports from earlier versions no longer load, and a grimoire saved in the browser by an earlier version starts fresh
- Choosing an edition or loading a custom script closes the edition window again
- Upgraded the app from Vue 2.7 (end of life) to Vue 3, with Pinia for UI state and vue-fontawesome 3
- Fixed stored XSS through night reminder text and custom image URLs: reminders are HTML-escaped before formatting, and image URLs are quoted in CSS `url()`
- Fixed custom scripts: bare string ids are accepted, reloading an edited script uses the new definitions, and players now receive homebrew jinxes, special and flavor
- Switched the build from Vue CLI (webpack) to Vite; the dev server starts in about a second and production builds take about a second
- Added automated tests: Vitest unit, data and WebSocket server tests, plus Playwright multiplayer tests
- Added a CI workflow that runs lint and all tests on PRs and posts a summary comment
- The WebSocket URL (`VITE_WS_URL`) and server port (`PORT`) can now be set through environment variables
- Added `npm run dev:server` and `npm run serve:local` for running live sessions fully locally
- The live session server can keep sessions in Postgres (`DATABASE_URL`), so a restart or deploy no longer loses games in progress. `docker compose up -d db` runs a local database; without one, sessions stay in memory as before
- Fixed the storyteller's player count being one too high after a player claimed a seat
- Vote history is now storyteller-only: players no longer record or see it (the `V` shortcut, menu entry and vote counter are hidden), and the "Accessible to players" setting was removed
- Fixed night and day lengths being recorded (and reported to analytics) by players instead of the storyteller
- Fixed seats still showing as occupied after their player left the session
- Fixed every player losing their seat when the storyteller's connection dropped or their page reloaded
- Fixed a newly seated player sometimes showing as disconnected, and the storyteller's ping including players who had left
- Fixed an error when cancelling the "join session" prompt
- Fixed the app failing to load when saved browser data was corrupt or outdated
- Fixed loading custom scripts on older browsers (Safari before 18.4, Firefox before 131)
- Replaced the browser's blocking alert, confirm and prompt popups with in-app dialogs (Enter confirms, Escape cancels) that don't freeze the live session
- The suggested channel name when hosting a session is now 10 random, easy-to-read characters instead of a number up to 10000, so it is much harder to guess
- Loading a custom script from a URL now shows an error when the request fails or the server answers with an error status, instead of failing silently
- The live session server is now its own package (`server/package.json`), is configured through environment variables (`PORT`, `TLS_CERT`, `TLS_KEY`, …), shuts down gracefully on SIGTERM and has a `/healthz` endpoint
- The server no longer answers every HTTP request with its metrics, which listed the names of all live sessions; metrics are now only at `/metrics`, behind a `METRICS_TOKEN` bearer token, without session names
- Fixed the server accepting connections from look-alike domains such as `clocktower.live.evil.com`; the allowed origins can now be set with `ALLOWED_ORIGINS`
- The server now rejects malformed session and player ids, drops malformed messages, and closes connections that send messages over 1 MiB instead of relaying them to everyone
- The server no longer logs message contents (which included every player's secret role) or IP addresses; logs are now JSON lines with levels (`LOG_LEVEL`)
- Fixed the server keeping every closed connection in memory until the whole session ended
- The server's rate limit now allows short bursts (a token bucket), and a rate-limited client reconnects instead of leaving the session with an error; the server uses distinct close codes for failed player secrets (4002), rate limiting (4003), sessions nobody hosts yet (4004) and a second storyteller (4005)
- The server speaks only the new live game protocol at `/v2/<session>`; the old message relay is gone, so browsers still running an older version of the app can't join live games until they reload

### Version 2.22.8
- Fixed errors when only the firstNight list is provided in the JSON
- Improved consistency of night order overlay when only one of the firstNight and otherNight lists are provided in the JSON

### Version 2.22.7
- Updated Magician/Legion and Mathematician jinxes

### Version 2.22.6
- Made Organ Grinder secret vote timed instead of instantaneous
- Added question marks on unknown votes for players during Organ Grinder secret vote
- Made Organ Grinder not revealed to be in play until the vote starts
- Added message during Organ Grinder secret vote to inform players that the vote is secret
- Fixed ST clicking players after a vote to change their vote sometimes not working
- Fixed ST clicking a Banshee player after a vote not being able to remove both votes (would previously just toggle between 1 and 2 votes)
- Made hand raise button in player menu hidden while a nomination is active, as the hand is hidden regardless and this could easily be confused with the player's voting hand

### Version 2.22.5
- Added Tor to first night order

### Version 2.22.4
- Updated character data to match Gardener and Bootlegger changes

### Version 2.22.3
- Fixed Game State Modal not opening with custom scripts selected
- Fixed loading scripts sequentially with the same homebrew character(s) in them causing an error
- Fixed custom reminders behaving like regular reminders on the grimoire

### Version 2.22.2
- Added Knaves and God of Ug
- Made the app default to the "Grimoire" view instead of the "Town Square" view when first opened
- Implemented official "generic" character icons
- Fixed Bootlegger not automatically being added when a homebrew NPC is the only homebrew on script
- Fixed empty bluffs not being saved to state when all players are cleared
- Fixed NPCs showing on the intro screen

### Version 2.22.1
- Made the Drunk, Marionette, and Lil' Monsta tokens able to be selected again, so that the randomiser may still "choose" these characters, but instead made the bag unable to be sent until these characters are deselected

### Version 2.22.0
- Migrated to official character art as default (with explicit permission from TPI), with an option to still use the unofficial art if desired
- Changed all night reminder texts to the official night reminder texts
- Added the official "Community Created Content" logo to the main page
- Made the "Clear All" characters button (if used by the ST) also clear characters for all players
- Made receiving a character as a player also clear all characters
- Made the Drunk, Marionette, and Lil' Monsta tokens unable to be selected when building a bag
- Added more "popular custom scripts" from the community
- Added support for the "background" property from the script meta

### Version 2.21.7
- Added Ventriloquist
- Added small warning for STs on the voting screen to inform them if there are some unoccupied seats

### Version 2.21.6
- Added Pope

### Version 2.21.5
- Added support for hand-raising (with explicit permission from TPI) using the space bar and from the player menu - the ST may force lower all player hands from the Players tab
- Moved the "Allow Self-Naming" setting from the Session tab to the Players tab

### Version 2.21.4
- Added Hindu
- Fixed Tor appearing at the top of the night order on base-3 scripts

### Version 2.21.3
- Fixed roles received sound effect not muting when sound effects were muted

### Version 2.21.2
- Added Zenomancer
- Added sound effect for players when roles are received

### Version 2.21.1
- Fixed custom reminders
- Changed custom reminders to use the default fabled icon instead
- Fixed night order modal not displaying with NPCs in play
- Fixed overlapping keys in edition modal

### Version 2.21.0
- Added the Loric character type, including the Big Wig and Tor
- Changed the character type of Bootlegger, Gardener and Storm Catcher to Loric
- Converted all logic using the term "Fabled" in the backend to "NPC"
- Moved Fabled & Loric into the main nightsheet.json
- Made characters automatically send to players when they are distributed, unless there is a Gardener or Tor in play
- Added a "Mock Assignments" feature that can be enabled from the help tab, allowing STs to preview their selected tokens on the grimoire, if they find that helps them verify the setup
- Added Minion & Demon info icons locally due to changes in the icon repository
- Made it so a Djinn automatically enters play if a script is loaded with jinxes on it
- Made it so a Bootlegger automatically enters play if a script is loaded with a Bootlegger rule or homebrew characters on it
- Made NPCs clear when a new script is loaded
- Made NPCS not clear when other characters are cleared
- Adjusted night order logic so the firstNight and otherNight lists from the script meta can include NPCs
- Made the night order token overlay hidden for players - the night order list can still be accessed with the 'n' key
- Fixed Damsel first-night reminder text
- Set self-naming to be allowed by default
- Added default player name if one is not specified
- Removed Secret Vote and Voting Twice options from the Vote History screen - they are still accessible in the menu
- Fixed all players getting kicked from their seats when the ST clears all characters
- Fixed player names not turning red on hover for players/spectators
- Fixed Discord link to the Unofficial Discord
- Added recommended Travellers for Catfishing

### Version 2.20.9
- Updated jinxes and night order to match official changes

### Version 2.20.8
- Added more vote time per player intervals (0.5s --> 0.1s)

### Version 2.20.7
- Added Wraith and Cacklejack

### Version 2.20.6
- Added Deus ex Fiasco and Princess

### Version 2.20.5
- Added setup leaf to Hermit
- Fixed Widow's firstNightReminder to no longer reference a non-existent night card

### Version 2.20.4
- Added Hermit

### Version 2.20.3
- Corrected Atheist, Fearmonger, Lord of Typhon, Beggar, Fibbin, Bone Collector, Pit-Hag, Scarlet Woman, & Voudon ability texts to match the official app and existing/upcoming physical tokens
- Changed Town Square view to hide the alignment of Travellers
- Added the ability to hide a custom script's title and author following the recent change to the official [JSON Schema](https://github.com/ThePandemoniumInstitute/botc-release/blob/main/script-schema.json)
- Added support for custom Bootlegger rules, following the recent change to the official [JSON Schema](https://github.com/ThePandemoniumInstitute/botc-release/blob/main/script-schema.json)
- Disabled the ability to add death shrouds during the night phase to avoid accidental shrouding - players can still be publicly killed during the night by flipping the tokens with 'G'
- Renamed "Remove All" characters to "Clear All" to disambiguate this menu option with "Remove All" players

### Version 2.20.2
- Corrected Fool & Bishop ability texts to match the official app and physical game
- Added missing "About To Die" reminder for the Organ Grinder

### Version 2.20.1
- Reverted change to hide name and author of script if a custom logo is being used
- Renamed remaining options that were still labelled "vote watching"

### Version 2.20.0
- Added opposing alignment functionality for both official and homebrew characters (with explicit permission from TPI)
- Added menu option for changing a players' alignment - this functionality is only client side and will never be shown to players, even for travellers
- Reduced player menu font size slightly to accommodate more options
- Added button in the player role modal to choose from regular, good, or evil aligned characters - this button can be toggled with the control key from the search bar
- Changed token glow to be based on alignment instead of character type
- Disabled ability to select all in-app text (except for the game state JSON)
- Fixed role modal not resetting when exited using escape key
- Moved self-naming, voting twice, and vote watching functionality from settings tab to hosting tab to simplify the menu
- Fixed voting twice to automatically disable all players' abilities to vote twice when the global option is disabled
- Renamed "vote watching" to "secret vote" to make its purpose more clear
- Added ability to cancel nomination before launching it by re-opening the player menu
- Fixed bluffs sometimes assigning to the wrong token
- Converted all app images to WEBP format
- Removed unused edition character type icons
- Changed behaviour of name and author of script to hide if a custom logo is being used
- Added search bar to reminder modal
- Fixed reminder tokens being slightly off-center
- Fixed fabled with duplicate reminders showing multiple copies in the reminder modal
- Removed Laissez un Faire from edition JSON, as it isn't an official script
- Replaced popular custom scripts list with more relevant scripts (includes LuF), and added a mention to botcscripts.com
- Removed dot-points from minion info and demon info descriptions
- Added JSON-driven night order support following the official [JSON Schema](https://github.com/ThePandemoniumInstitute/botc-release/blob/main/script-schema.json), including curated night order for base-3 scripts (if this is used, fabled and off-script travellers that act at night will always act after dusk)
- Fixed off-script travellers not appearing in night order modal
- Added custom jinx support for homebrew characters, once again following the official [JSON Schema](https://github.com/ThePandemoniumInstitute/botc-release/blob/main/script-schema.json)
- Updated Organ Grinder and Vizier ability texts
- Corrected Widow and Lil' Monsta ability texts to match the official app and upcoming physical tokens
- Removed Riot from night order, as it was not added in any official tools

### Version 2.19.1
- Added Wizard
- Fixed character setup warning overlapping with character tokens on large scripts in fullscreen mode

### Version 2.19.0
- Added Xaan
- Updated jinx list to include reordered list, new Leviathan/Riot jinxes, and removed Alchemist/Vizier jinx
- Updated Alchemist, Riot, and Al-Hadikhia ability texts
- Updated Cannibal & Lycanthrope reminder tokens
- Change "traveler" to "traveller" internally, and added continuing support for old scripts that use "traveler"

### Version 2.18.5
- Always display pronouns when set

### Version 2.18.4
- Add Gnome
- Update Boomdandy, Lycanthrope, Snitch, Nightwatchman, Damsel, King, Vizier, Plague Doctor, Farmer, and Ahsaahir abilities, as well as Kazali/Soldier and Kazali/Goon jinxes
- Add new Cannibal/Poppy Grower jinx
- Remove Organ Grinder/Lil' Monsta and Lycanthrope/Gambler jinxes
- Fix blue gradient for Settings menu tab

---

### Version 2.18.3
- Fix homebrew character reminders (again)
- Fix homebrew character icons in night order and character sheet
- Update the image clone scripts to use rimraf and copyfiles

---

### Version 2.18.2
- Fix homebrew characters with multiple alignment-shifted images failing to display character icons on reminders
- Update Acrobat and Organ Grinder

---

### Version 2.18.1
- Fix players being able to vote while not connected to their seat
- Hosting a new Session now clears all reserved seats
- Added a ToolTip to the seat icon to clarify the reserved/connected state

---

### Version 2.18.0
- Players that lose connection to their active session have their seats reserved in case they reconnect
- Reserved seats cannot be claimed by another player and have their chair icon display as red
- If a player reconnects they can claim their reserved seat using the "Claim seat" button as if it were an unclaimed seat
- The Storyteller can manually empty a reserved seat with the "Empty seat" button as if it were a claimed seat
- Players manually vacating a seat using the "Vacate seat" or "Leave Session" buttons do not reserve the seat they vacated

---

### Version 2.17.1
- updated fabled json to include Bootlegger, Ferryman, and Gardener
- fixed inconsistency with official app and physical game where characters with multiple of the same reminder would only show one leaf
- fixed icon spacing in the night order modal
- added dusk and dawn to night order sheet for Vizier and Leviathan night order positions to make sense
- fixed minion & demon info positions in night order to reference the nightsheet.json
- fixed scrolling in character menus for large scripts (this only works when the modals are maximised)

---

### Version 2.17.0
- cleaned up character JSON to create consistent reminder tokens and ability texts
- updated nightsheet.json as per latest updates
- update the build to pull images from https://github.com/tomozbot/botc-icons
- added Boffin role
- removed full stop after night order reminders

---

### Version 2.16.4
- fixed minor spelling mistakes in code documentation
- fixed Banshee votes being shown as the singular form "2 vote" during a nomination if no other players voted

---

### Version 2.16.3
- adjusted the Add Fabled and Choose & Assign windows to be more mobile friendly

---

### Version 2.16.2
- fixed issue regarding the grimoire being clipped on mobile devices ([#11](https://github.com/nicholas-eden/townsquare/issues/11))
- fixed issue with demon head image in center being clipped on mobile devices
- increased text sizes on mobile devices
- adjusted windows on mobile to be more mobile friendly

---

### Version 2.16.1
Updated character night order to be consistent with script tool

---

### Version 2.16.0
- Add ability to use json from clipboard to upload script (by @alexanderfletcher)

---

### Version 2.15.4
- fixed flickering of add reminder token
- added redirect to Chinese version

---

### Version 2.15.3
- add Huntsman/Damsel, Noble, Al-Hadikhia, Golem, Fearmonger, Puzzlemaster, Alchemist, Engineer, Riot, Psychopath, Atheist, Nightwatchman to list of available characters
- fixed game state JSON not handling custom Fabled correctly

---

### Version 2.15.2
- added mobile web application support
- show correct number of leaves on roles with global reminders
- fixed a bug with traveler list showing up when assigning demon bluffs
- fixed a bug with homebrew scripts that contained negative night order positions

---

### Version 2.15.1
- fix Mephit not showing up on scripts, futureproof Mephit name change
- add Boomdandy to list of available characters

---

### Version 2.15.0
- clean up transparent portions of icons
- add Magician & LLeech to list of available characters

---

### Version 2.14.0
- added Farmer to list of available characters

---

### Version 2.13.0
- fix players being moved or removed during nomination
- add vue linter
- use "Exile" rather than "Banishment" for exiles
- added global animation toggle for better performance
- added record vote history toggle to session menu, and clear vote history button
- add support for custom Fabled characters
- show Jinxed interactions on character reference list
- add 'marked for execution' indicator

---

### Version 2.12.0
- tweak reference sheet to better fit screen in single column layout
- add warning icon overlay for setup roles on character assignment modal
- added Heretic and Marionette plus King/Choirboy and the Gangster to list of available characters

---

### Version 2.11.0
- new design for character reference sheet
- automatically switch to grimoire view when joining a session through a link
- fixed demon bluffs showing on public town square
- fixed a bug that prevented connecting to a session when previously being connected and joining through a link

---

### Version 2.10.0
- added [nomination log indicator](https://fontawesome.com/icons/book-dead).  When a nomination log [v] is available, the number of currently visible entries is displayed. Clicking the indicator can reveal/hide the nomination log.
- fix issue where a player and storyteller updating the same players pronouns at around the same time causes an infinite loop disconnecting the session.
- fix bug with shifting roles when the storyteller deletes a player
- added Poppygrower to list of available characters

---

### Version 2.9.1
- fix gamestate JSON not showing (custom) roles and failing to load states with custom scripts properly
- fix gamestate not stripping out special characters from role.id on load
- made character assignment modal a bit prettier
- got rid of the extra pixels on the  Soldier icon
- fixed lengthy live session channel names not being correctly cut off
- hide player names in night order / character reference popup when town square is public
- fix (pre-)vote calculation being off by one if the nominee votes

---

### Version 2.9.0
- added support for assigning pronouns to players and display of the pronouns in a tooltip on the player name.
- added button to modals that allows the user to maximize them
- added Mephit and Snitch to roles.json

---

### Version 2.8.0
- added hands-off live session support for homebrew / custom characters again!
- added custom image opt-in that will prevent any (potentially malicious / harmful) images from loading until a player manually allows them to

---

## Version 2.7.0
- added support for assigning duplicate characters to more than one player (like Legion)
- further live session bandwidth optimizations
- sessions can now be joined by pasting the whole link into the popup (thanks @davotronic5000)
- fabled night order bug fixed
- added Legion to list of available characters (thanks @eddgabriel)
- added support for mp4/webm video backgrounds
- added tooltips to night order popup

---

## Version 2.6.0
- night mode can be toggeled with [S] now (thanks @davotronic5000)
- night order shows which players are dead

---

## Version 2.5.0
- all travelers from the base editions are now optionally available (thanks @davotronic5000)
- night order shows player names near roles now

---

## Version 2.4.0
- added spoiler role (Pixie!)
- fixed bug with ST sending out roles that are not part of the current edition / script (ie. travelers or base set roles)
- better Lycanthrope icon (thanks @AWConant)

---

## Version 2.3.1
- better vote history design and added timestamps
- adjusted player menu styling on smaller screens
- improved CONTRIBUTING.md description of hosting your own copy

---

## Version 2.3.0
- added spoiler role (Lycanthrope!)
- fixed copy to clipboard in Firefox
- fixed non-countdown votes still playing countdown sound for a split second

---

## Version 2.2.1
- clearing players / roles now also clears Fabled
- fix list of locked votes showing unlocked votes sometimes

---

## Version 2.2.0
- added [V] hotkey to open nomination history (thanks @lilserf)
- updated roles according to official Wiki changes
- adjusted roles night order

---

## Version 2.1.1
- show vote results at the end of a vote
- fixed global reminders not showing up anymore when the associated role is assigned to a player
- adjusted backend metrics


---

## Version 2.1.0
- reduced countdown volume by 10db
- added a mute toggle to the Grimoire menu (currently only silences the countdown)
- pressing [J] while in a session will now leave the session
- always show reminder add button when on a mobile device that doesn't support hovering
- removed screenshot feature as it is no longer useful

---

## Version 2.0.4
- fix bug with live sessions that contain travelers from a different set
- fix server channel cleanup

---

## Version 2.0.3
- load roles that belong to different editions (like travelers) from gamestate
- close session when missing custom roles and open edition modal
- added a few more metrics

---

## Version 2.0.2
- fix nomination history type not detecting travelers
- fix live session domain whitelist
- fix build path
- fix changelog version numbering

---

## Version 2.0.1
- clearing the nomination history as the Storyteller clears it for the players too
- vote buttons should work in all situations correctly now
- fixed some minor styling and live session issues

---

## Version 2.0.0
- The project is now available under its own domain: [clocktower.live](https://clocktower.live)
- Added a feature that allows a live session Storyteller to automatically (and safely) distribute assigned
  characters to all players that have claimed a seat, eliminating the need to manually tell every player their role
- Visible "night phase" that can be toggled by the Storyteller
- Voting history added with nomination and vote results
- Optional, audible voting countdown added (featuring an actual clock tower bell!)
- Fabled show up on the Night Order sheet and affect Grimoire night order counters
- Current game state can now be easily exported and imported in the form of a JSON text code
- Voting can be paused and sped up / slowed down in 0.5 second increments by the Storyteller
- Voting terminology changed to "Hand UP" / "Hand DOWN" and iconography updated
- Added meta-data support for custom scripts, that currently supports `name`, `author` and a custom `logo` through a
  `_meta` role (note that a customized logo will not be synced to players in a live session)
- Players can no longer claim seats that are already occupied and only the Storyteller can vacate seats of other players
  (players can still vacate their own seat)
- Characters selected in the bluff window now also show up in the list of reminder tokens
- Homebrew scripts / custom characters no longer automatically load in live sessions, for 2 reasons:
  - the players in a live session have no control over the script that the storyteller loads,
    so a malicious storyteller could load a custom script that contains harmful / inappropriate images
  - some homebrew scripts are quite big JSON files and synching these through the live session
    server can cause traffic / performance issue easily
  - this change may be reverted in the future when I figure out a way to sync custom characters safely and without
    such a big impact on performance constraints
- Buggy (spamming) live session connections will now be terminated on the server side and display an error message
- Balloonist reminder tokens adjusted
- Live session URLs shortened
- Deus Ex Fiasco and Stormcatcher Fabled added / updated
- Custom Reminder text looks better when there is a lot of text
- added a README for the backend server
