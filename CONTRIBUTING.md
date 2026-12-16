# Contributing Guide

Hi! I'm really excited that you are interested in contributing to this project. 
Before submitting your contribution, please make sure to take a moment and read through the following guidelines:

- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Issue Reporting Guidelines](#issue-reporting-guidelines)
- [Pull Request Guidelines](#pull-request-guidelines)
- [Development Setup](#development-setup)
- [Project Structure](#project-structure)

## Issue Reporting Guidelines

- Report a new issue either through [GitHub](https://github.com/bra1n/townsquare/issues/new/choose) or [Email](mailto:steffen@baumgart.biz)
- Please include with your issue the browser and operating system you're using as well as steps necessary to reproduce the bug, if any
- Be patient, I'm working on this project in my spare time :-)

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
  
- You'll need to update the `CHANGELOG.md` with a description of your changes before you open a pull request and your code
  should pass the lint check.

## Development Setup

You will need [Node.js](http://nodejs.org) **version 22+** and a Chrome browser.

After cloning the repo, run:

``` bash
$ npm install
$ npm run fetch-assets   # downloads character icons (needed once)
```

The development server (Vite) can be started with `npm run dev` (or `npm run serve`, which also
re-fetches the icons). It connects live sessions to the production server at
`wss://clocktower.live:8001/`.

### Running the live session server locally

To work on live sessions (hosting, joining, voting) without touching production, run the
WebSocket server and point the app at it, in two terminals:

``` bash
$ npm run dev:server     # ws://localhost:8001, NODE_ENV=development
$ npm run serve:local    # app with VITE_WS_URL=ws://localhost:8001/
```

Open the app in two browser profiles (or a normal and a private window) to play as storyteller and
player at the same time. The server's `PORT` can be changed in development; if you do, set
`VITE_WS_URL` to match.

### Tests

See [`tests/README.md`](tests/README.md). In short: `npm test` for unit, data and server tests and
`npm run test:e2e` for the Playwright multiplayer tests. Pull requests get a test summary comment.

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

  - **`store`**: the VueX data store and modules
    
    - **`modules`**: VueX modules that live in their own namespace
