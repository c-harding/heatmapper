# heatmapper

A heatmap of your Strava activities and routes, designed to load quickly.
It is live at https://heatmapper.charding.dev/, and needs a recent browser.

[![Demo](https://user-images.githubusercontent.com/8607022/106386528-50cd2800-63cd-11eb-97b5-f2bb59162c35.png)](https://heatmapper.charding.dev/)

## Features

- **Activities and routes**: every activity you have recorded, or every route you have saved, drawn together on one map.
- **Filters**: by sport, dates, distance, elevation gain, gear, recording device, starred routes, and whether an activity is private or a commute.
  Filters can be undone, and are remembered between visits.
- **Grouping**: the list in the sidebar can be grouped by week, month or year, with stats for each group.
- **Selection**: pick one item, or several at once, to highlight them on the map and see their stats together.
  Past activities can stay on the map as a background layer.
- **Map styles**: Natural (with hillshade and contours) and Minimal, each light or dark, as well as Mapbox's own styles, and optional 3D terrain.
- **Calendar**: every activity as an event in a calendar app, by [subscribing to a link](#calendar).

### Loading quickly

Activities and routes are kept in the browser, in IndexedDB, so a return visit shows the map straight away and asks Strava only for the time ranges it does not have yet.
The server streams them over a WebSocket as Strava returns each page, so the map fills in as they arrive rather than all at the end.

### Calendar

You can subscribe to your Strava activities as a calendar.
Create a link in Settings and enter it into your calendar app, and you will see all your past activities at the date and time that they happened, with new ones appearing when the app next checks, which for some apps is only once a day.
Each event has the activity's name and sport, start location, times, distance, elevation, pace or speed and heart rate, and a link to it on Strava.
Private activities are included too if you allow it when connecting to Strava, so keep the link to yourself, or leave them out in Settings.

The link is an `.ics` address with a secret token, served at `/calendar/<token>.ics`.
It has its own Strava login, which only asks for activities, so it keeps working after the browser signs out.
Each request for it fetches the whole history from Strava, so it suggests that calendar apps check every six hours, though each app picks its own interval.
Deleting the link in Settings, signing out everywhere, or revoking the app's access in Strava ends it.
Settings shows when a calendar app last fetched it, and if Strava stops accepting its login, says so and offers to reauthorise it.

## Project layout

- [`client/`](client): the frontend, in Vue with Mapbox GL.
- [`server/`](server): the backend, in Express, which signs in to Strava, talks to its API, and serves the built frontend.
  It also contains a mock of Strava, in [`server/mock-strava/`](server/mock-strava).
- [`shared/`](shared): types and config used by both.
- [`e2e/`](e2e): Playwright tests, run against the mock of Strava.
- [`scripts/`](scripts): the scripts behind the root `yarn` commands below.

## Getting started

You need [node](https://nodejs.org/en/download/) and [yarn](https://yarnpkg.com/en/docs/install/).
[tmux](https://github.com/tmux/tmux/wiki) is needed for `yarn dev`, and [Docker](https://www.docker.com/products/docker-desktop) with [Docker Compose](https://docs.docker.com/compose/) for running the built app in a container.

1. Run `yarn` to install the dependencies.
2. Copy [`sample.env`](sample.env) to `.env`, and fill it in.
   It needs a Strava API application, from https://www.strava.com/settings/api, and a [Mapbox token](#mapbox-token).
3. Run `yarn dev`, and open http://localhost:8081.

To try the app without a Strava account, run `yarn dev --mock` instead.
Only the Mapbox token is needed.

### Mapbox token

Create a token at https://account.mapbox.com/access-tokens/.
The default public scopes are enough.

A token with URL restrictions only works from the origins it lists, and otherwise the map stays blank.
Allow:

- each deployment's `SERVER_DOMAIN`, such as `https://heatmapper.charding.dev`
- `http://localhost:8080` to `http://localhost:8099`, which covers the dev servers, the container, and every [worktree](#working-on-several-branches-at-once)

An unrestricted token needs none of this, but anyone can use it once it is served to their browser.

Each deployment's env file in [`dist/`](#building-and-deploying) has its own `MAPBOX_TOKEN`, separate from the one in `.env`, so each deployment can have a token restricted to its own domain, and local development one restricted to `localhost`.

## Development

### `yarn dev`

Run the backend and frontend dev servers together in tmux, and attach to them.
Ctrl-C in either one stops both.
To leave them running, detach with <kbd>^b</kbd> <kbd>d</kbd>; `yarn dev` or `tmux attach` reattaches.

Servers that are already running are used as they are, unless one of them has stopped.

- `--background` (`-A`) leaves them running in the background instead of attaching.
- `--restart` (`-r`) restarts them anyway.
- `--no-start` (`-R`) uses only servers that are already running, and fails otherwise.
- `--stop` stops them, and waits until they have let go of their ports.
- `--mock` (`-m`) has the backend serve a mock of Strava and use it in place of Strava; `--no-mock` (`-M`) makes sure it uses Strava itself.
  Running servers in the other mode are restarted.

The mock's consent form lets you untick permissions, its logins are kept in `server/sessions-mock`, and the `MOCK_*` settings in `.env` choose its data and delays, as described in [`sample.env`](sample.env).
The map still loads from Mapbox.

The frontend dev server (port 8081) reloads on save, and forwards API requests to the backend (port 8080).
The backend dev server serves the latest build of the frontend, from `yarn build`.
`yarn dev` can also be run inside [`client/`](client) or [`server/`](server) to start just that one.

### `yarn e2e`

Run the Playwright tests against the mock of Strava, on servers of their own (ports 18080 and 18081, or `E2E_SERVER_PORT` and `E2E_CLIENT_PORT`).
They need Chromium, downloaded once per machine with `yarn --cwd=e2e playwright install chromium`.

For the tests, the mock also answers two routes of its own.
`GET /mock-strava/_log` lists the requests it has had (`mockRequests()` in `e2e/tests/helpers.ts`).
`POST /mock-strava/_fail` with `{ token, path?, status, times? }` makes the next `times` requests (1 by default) sent with that refresh or access token, on that path or those paths if given, answer `status`, or go unanswered with `"drop"`; several for one token play out in order.
`DELETE /mock-strava/_fail` with `{ token?, path? }` withdraws those for that token and naming those paths, or all of them (`failMock()` and `clearMockFailures()`).
Keyed to one session's token, a failure leaves tests running alongside unaffected.

### `yarn prettier`, `yarn lint` and `yarn typecheck`

Format, lint and typecheck every package.

### `yarn load-styles`

Fetch the map styles described in [`scripts/style-sources`](scripts/style-sources), and write them to `client/public/styles/generated`, which is not checked in.
`yarn dev` and `yarn build` do this themselves when a style is missing or its source has changed; run it by hand with `--force` to pick up changes made upstream.

## Building and deploying

Deployments are configured by env files in [`dist/`](dist): copy [`dist/sample.env`](dist/sample.env) to `dist/.env`, or to `dist/<name>.env` for each of several deployments.
Commands that use one take `-e <name>`, or `-e -` for the current branch's name, and otherwise use `dist/.env`.

- `yarn build` builds the frontend and backend together into `dist/`.
- `yarn container` runs the build in Docker Compose.
  Add `--build` to rebuild the image, and `-d` to run it in the background; `docker compose down -v` stops it.
- `yarn build-container` runs `yarn build` and then `yarn container --build`.
  A container left running with `-d` keeps running until the new one is ready.
- `yarn deploy` copies the build to the server named by `DEPLOY_HOST`, and (re)starts it there.
- `yarn build-deploy` runs `yarn build` and then `yarn deploy`.
- `yarn connect` logs in to that server, which is a quick way to check that `yarn deploy` will be able to.

### Strava webhooks

Strava tells the app through a webhook when an athlete revokes its access, so that their login can be removed.
It allows one webhook subscription per app, so one deployment, `WEBHOOK_RECEIVER`, receives the events and passes them on to the others; see [`dist/sample.env`](dist/sample.env).
`yarn webhook-subscription -e <name>` shows where the subscription points, and with `--update` moves it to that deployment.

## Working on several branches at once

`yarn worktree` manages [git worktrees](https://git-scm.com/docs/git-worktree) under `.worktrees/`, each with its own pair of dev servers running side by side.
Use it rather than `git worktree`, as it also allocates ports and shares the credentials and logins.
Every command takes `--help`.

```sh
yarn worktree add my-branch              # .worktrees/my-branch, on the next free ports
yarn worktree add main -b hotfix         # a new branch hotfix, starting at main
yarn worktree dev my-branch              # its dev servers, in the background; --attach to attach
yarn worktree list                       # every worktree, its ports, and whether its servers are up
yarn worktree remove my-branch           # stop its servers and delete it, keeping the branch
yarn worktree bootstrap .worktrees/wip   # set up one made with plain git worktree add
```

`add` takes a commit-ish as `git worktree add` does, and the directory is named after it, so `fix/localStorage` lands in `.worktrees/fix-localstorage`.
`remove` refuses if anything would be lost, unless given `--force`.

`yarn worktree backup <label>` keeps a ref to `HEAD` before a history rewrite, as `refs/backup/<worktree>/<time>-<label>`, which unlike a branch or tag is neither moved by a rebase nor pushed.
`yarn worktree backups` lists them, and `--delete` removes them.

### What a worktree shares

Each worktree's `.env` holds only its ports, and takes everything else from the main checkout's through an `EXTENDS` line, which only [`shared/config/dotenv.js`](shared/config/dotenv.js) understands:

```sh
EXTENDS=../../.env
SERVER_PORT=8082
VITE_DEV_PORT=8083
SERVER_DOMAIN=http://localhost:8083
SESSIONS_DIR=../../server/sessions
```

- **Ports** are handed out in pairs from 8080 to 8099.
  Strava allows any `localhost` callback, and a [Mapbox token](#mapbox-token) restricted to the origins listed above covers them all.
- **Logins** are shared through `SESSIONS_DIR`, since cookies ignore the port; caches in the browser are not.
- **Deploy env files** are taken from the main checkout's `dist/`, unless the worktree has its own.
  `yarn container` is the exception, as the image is built from the worktree's own `dist/`: run it from the main checkout, or give the worktree its own env file.
