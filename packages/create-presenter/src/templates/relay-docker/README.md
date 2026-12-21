# {{ projectTitle }}

A relay for live Presenter.js presentations, in a container that runs on Docker.
Use the relay for presentation remote control and for live audience responses.

## Run it

```
docker build -t {{ projectName }} .
docker run -p 8787:8787 --env-file .env -v {{ projectName }}-data:/data {{ projectName }}
```

Or without Docker: `npm install`, then `npm start` with `PRESENTER_RELAY_SECRET` set.

Phones need to reach it over HTTPS, so put it behind the host's HTTPS address or a proxy. If the
address phones use differs from the one presentations connect to, pass `--public-url`.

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

Rooms are deleted after 30 days. To change that, set
`PRESENTER_RELAY_EXPIRE_AFTER` in `.env`, to a time like `7d` or to `never`.

## Let others use it

To let someone else present with this relay without sharing its secret, make
them an invite: open `/admin` and make one under Invites. Or from a terminal,
with `PRESENTER_RELAY_SECRET` set:

```
npx presenter relay invite --name alice --expires 30d --url <the relay's address>
```

They set `PRESENTER_RELAY_INVITE` to the invite instead of the secret.
`--prefix` limits which room names the invite can open. To stop an invite
working, delete it on the admin page, or run:

```
npx presenter relay revoke alice --url <the relay's address>
```

To let anyone use the relay, add `--open` to the command in the `Dockerfile`.
