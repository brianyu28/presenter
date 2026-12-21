# {{ projectTitle }}

A relay for live Presenter.js presentations, running on Cloudflare Workers with
a Durable Object for each presentation. Use the relay for presentation remote
control and for live audience responses.

## Deploy

1. Install its dependencies: `npm install`
2. Log in to Cloudflare: `npx wrangler login`
3. Make a secret for the deployed relay: `npx presenter relay secret`. Keep it
   somewhere safe, like a password manager. The one in `.dev.vars` is only for
   running the relay on this computer.
4. Give the relay its secret: `npm run secret`, and paste it in.
5. Deploy: `npm run deploy-relay`

Wrangler prints the relay's address, like `https://{{ projectName }}.<you>.workers.dev`.

## Use your own domain

If your domain's DNS is on Cloudflare, uncomment `routes` in `wrangler.jsonc`
and set its `pattern` to the address, like `live.example.com`. Then deploy
again: Cloudflare sets up the address and its certificate. Presentations then
connect to `https://live.example.com`, and the audience's links and QR codes
use it too.

## Use it from a presentation

Set these values in the presentation's `.env` (or its environment):

```
PRESENTER_LIVE_URL=https://{{ projectName }}.<you>.workers.dev
PRESENTER_RELAY_SECRET=<the relay's secret>
```

The relay's secret lets the presentation open rooms. `.env` should not be
committed to git.

## Manage its rooms

Each presentation gets a room for its responses. Open `/admin` on the relay's
address and sign in with the relay secret to see every room, which version of
Presenter.js the relay runs, and to delete rooms. Or from a terminal, with
`PRESENTER_RELAY_SECRET` set:

```
npx presenter relay rooms --url <the relay's address>
npx presenter relay delete spring-talk --url <the relay's address>
npx presenter relay delete --unused-for 90d --url <the relay's address>
```

Rooms are deleted after 30 days. To change that, set `EXPIRE_AFTER` in
`wrangler.jsonc`, to a time like `"7d"` or to `"never"`.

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

To let anyone use the relay, set `RELAY_OPEN` to `"true"` in `wrangler.jsonc`.

## Run it locally

`npm run dev` runs the relay on this computer, with the secret from `.dev.vars`.
