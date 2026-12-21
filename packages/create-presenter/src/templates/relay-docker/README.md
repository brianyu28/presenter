# {{ projectTitle }}

A relay for live Presenter.js presentations, in a container that runs on Docker.
Use the relay for presentation remote control and for live audience responses.

## Run it

```
docker build -t {{ projectName }} .
docker run -p 8787:8787 --restart unless-stopped --env-file .env \
  -v {{ projectName }}-data:/data {{ projectName }}
```

Or without Docker: `npm install`, then `npm start` with
`PRESENTER_RELAY_SECRET` set.

Put it behind an address with HTTPS, like the host's own or a proxy's. Phones
use the same address that the presentation connects to. If theirs has to be
different, add `--public-url` and their address to the command in the
`Dockerfile`.

## Update it

The relay's code comes from the `presenter` package, at the version in
`package.json`. To update it, change that to the latest version, then build and
run the image again.

## Use it from a presentation

In the presentation's `.env` (or its environment):

```
PRESENTER_LIVE_URL=https://relay.example.com
PRESENTER_RELAY_SECRET=<the secret from this relay's .env>
```

## Manage its rooms

Each presentation gets a room for its responses. Open `/admin` on the relay's
address and sign in with its secret to see every room, which version of
Presenter.js the relay runs, and to delete rooms. Or from a terminal, with
`PRESENTER_RELAY_SECRET` set:

```
npx presenter relay rooms --url <the relay's address>
npx presenter relay delete spring-talk --url <the relay's address>
npx presenter relay delete --unused-for 90d --url <the relay's address>
```

Rooms are deleted 30 days after their presenter last left. To change that, set
`PRESENTER_RELAY_EXPIRE_AFTER` in `.env`, to a time like `7d` or to `never`.

## Let others use it

To let someone else present with this relay without sharing its secret, make
them an invite: open `/admin` and make one under Invites. Or from a terminal,
with `PRESENTER_RELAY_SECRET` set:

```
npx presenter relay invite --name alice --expires 30d --url <the relay's address>
```

They set `PRESENTER_RELAY_INVITE` to the invite instead of the secret. An
invite opens new rooms and ones that it opened before, but not anyone else's.
`--prefix` limits which names its rooms can have. To stop an invite working,
delete it on the admin page, or run:

```
npx presenter relay revoke alice --url <the relay's address>
```

This also disconnects the presenters and remotes of the rooms it opened. The
relay's secret still opens those rooms, with their responses.

To let anyone use the relay, set `PRESENTER_RELAY_OPEN` to `true` in `.env`.
