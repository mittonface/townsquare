# Contributing Guide

Hi! I'm really excited that you are interested in contributing to this project. 
Before submitting your contribution, please make sure to take a moment and read through the following guidelines:

- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Issue Reporting Guidelines](#issue-reporting-guidelines)
- [Pull Request Guidelines](#pull-request-guidelines)
- [Development Setup](#development-setup)
- [Project Structure](#project-structure)
- [Architecture](#architecture)

## Issue Reporting Guidelines

- Report a new issue through [GitHub](https://github.com/mittonface/townsquare/issues/new/choose)
- Please include with your issue the browser and operating system you're using as well as steps necessary to reproduce the bug, if any
- Be patient, this project is maintained in spare time :-)

## Pull Request Guidelines

- The `main` branch is what is currently deployed to the website. All development should be done in dedicated branches.

- The `develop` branch contains the changes that will be deployed to main next. In order to prepare a release, development
  branches should have their Pull Request against `develop` and only releases should be merged from `develop` into `main`. 

- Work in the `src` folder and **DO NOT** checkin `dist` in the commits.

- It's OK to have multiple small commits as you work on the PR - GitHub will automatically squash it before merging.

- If adding a new feature:
  - Provide a convincing reason to add this feature. Ideally, you should open a suggestion issue first before working on it.
  - Feel free to write a test for it, but so far I didn't have time for that.

- If fixing a bug:
  - If you are resolving a special issue, add `(fix #xxxx[,#xxxx])` (#xxxx is the issue id) in your PR title for a better release log, e.g. `update entities encoding/decoding (fix #3899)`.
  - Provide a detailed description of the bug in the PR. Live demo preferred.
  
- Don't edit `CHANGELOG.md` (it would conflict with every other open pull request). Add a fragment
  `changes/<issue-or-pr>-<slug>.md` with one bullet describing your change (see
  [changes/README.md](changes/README.md)), or ask for the `no changelog` label. The release pull request
  folds the fragments in with `npm run changelog:release`. Your code should pass the lint check.

## Development Setup

You will need [Node.js](http://nodejs.org) **version 22+** and a Chrome browser.

After cloning the repo, run:

``` bash
$ npm install
$ npm run fetch-assets   # downloads character icons (needed once)
```

The icons come from two third-party repositories, pinned to specific commits in `assets.lock.json`
(see `scripts/fetch-assets.mjs`). The download is skipped when `src/assets/icons` already matches the
lock; run `npm run update-assets` to move the pins to the latest upstream commits.
An `.nvmrc` is provided for `nvm use`.

The development server (Vite) can be started with `npm run dev` (or `npm run serve`, which also
re-fetches the icons). The offline grimoire works on its own. Live sessions (hosting, joining,
voting) need the game server and an account, so run those locally too.

### Running the live session server locally

Live games need player accounts (ADR 0002), and accounts need Postgres. Start the database with
Docker (needs Docker Compose), then the game server and the app, in two terminals:

``` bash
$ docker compose up -d db   # Postgres 17 on localhost:55432, data in a named volume
$ DATABASE_URL=postgres://townsquare:townsquare@localhost:55432/townsquare npm run dev:server
$ npm run dev               # the app on http://localhost:8080
$ docker compose down       # when you're done; the data stays
```

If Docker Hub pulls fail for you (as they do on GitHub's CI runners), the official image is also
mirrored at `public.ecr.aws/docker/library/postgres:17`.

The app's dev server proxies `/api` and `/v2` to the game server on port 8001, so everything is
on one origin as in production and the sign-in cookie just works. Open
`http://localhost:8080` (the development cookie is only set for `localhost`), sign up from the
menu's Live Session tab, and use two browser profiles (or a normal and a private window), each
with its own account, to play as storyteller and player at the same time. If you change the
server's `PORT`, set `GAME_SERVER_URL=http://localhost:<port>` for the app.

Without `DATABASE_URL` the server still starts, but every live game is refused and the app says
live games are unavailable. The server applies the migrations in `server/migrations/` when it
starts. See [`server/README.md`](server/README.md#database).

### Tests

See [`tests/README.md`](tests/README.md). In short: `npm test` for unit, data and server tests and
`npm run test:e2e` for the Playwright multiplayer tests (which need the database above running). Pull requests get a test summary comment.
The Postgres tests skip unless `TEST_DATABASE_URL` is set; with the database above running:

``` bash
$ TEST_DATABASE_URL=postgres://townsquare:townsquare@localhost:55432/postgres npm test
```

### Deploying to GitHub pages or with a non-root path

Deploying a forked version to GitHub Pages or running your local
development copy in a sub-path (instead of the web root) requires building with that path as the
base, removing the CNAME file, and updating the GitHub Pages configuration. Otherwise, your fork
will think it should be served at clocktower.live instead of \<user\>.github.io/townsquare/.

For example, to deploy your forked `townsquare` project to GitHub Pages:
```bash
npx vite build --base /townsquare/
```
or set `base: "/townsquare/"` in `vite.config.mjs`.

### Committing Changes

Commit messages should be verbose enough to allow someone else to follow your changes and should include references to issues that are being worked on.

### Commonly used NPM scripts

``` bash
# dev server with hot reload (http://localhost:8080)
$ npm run dev

# production build into dist/ (fetches icons first)
$ npm run build

# serve the production build locally
$ npm run preview

# run linting scripts
$ npm run lint

# run the tests
$ npm test
$ npm run test:e2e
```

## Project Structure

- **`dist`**: contains built files for distribution.

- **`public`**: static assets and templates that don't need to be built dynamically.
  
- **`server`**: NodeJS code for the live session backend server.

- **`src`**: contains the source code. The codebase is written in ES2015.

  - **`assets`**: contains all graphical assets like images, fonts, icons, etc.

    - **`editions`**: edition logos and icons

    - **`fonts`**: webfonts used on the page

    - **`icons`**: character token icons
      
    - **`sounds`**: sound effects used on the page

  - **`components`**: the internal components used in the project
  
    - **`modals`**: the modals have a separate subfolder

  - **`game`**: the game clients components talk to (`useGame()`, `useSession()`), and helpers
    that read a game view

  - **`stores`**: the Pinia store for UI-only state (`useUiStore()`)

  - **`utils`**: small shared helpers (dialogs, images, analytics)

## Architecture

- **`engine/`**: the game engine, pure TypeScript. It owns the game state: `apply(state, actor,
  command)` changes it and `view(state, viewer)` gives each viewer only what they may see. See
  [`engine/README.md`](engine/README.md).
- **`src/`**: the Vue 3 single-page app. Components read the game from a client's `view` and change
  it with `send(command)` (`src/game/`); UI-only state is in a Pinia store (`src/stores/ui.ts`). The
  offline grimoire runs the engine in the browser (`LocalGameClient`). Hosting or joining a live
  session (`useSession()`) switches to a `RemoteGameClient`, which sends commands to the server
  and shows the views it receives.
- **`server/`**: a Node WebSocket server that hosts the engine for live games at `/v2/<session>`:
  it applies each member's commands and sends everyone their own view. See
  [`server/README.md`](server/README.md).
- **`tests/`**: engine, unit, data and server tests (Vitest) and Playwright end-to-end tests; see
  [`tests/README.md`](tests/README.md).

See [ADR 0001: server responsibilities and voice](docs/adr/0001-server-responsibilities-and-voice.md),
the [game engine design](docs/design/game-engine.md) and the
[UI migration guide](docs/design/ui-engine-migration.md) for the reasoning. Please read them before
making larger changes to the engine, the clients or the server.
