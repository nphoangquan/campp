# Camp

Camp is a browser-based real-time communication platform for teams and communities. It supports dedicated workspaces (servers), text and voice channels, direct messaging between users, and administrative tooling: role-based access, per-channel permission overrides, and moderation features such as kicks, bans, and audit logging.

> **Portfolio project, non-commercial.** Camp is a personal project built to learn and to show my work.
> It is not a commercial product or a business. See [Disclaimer](#disclaimer) and [Credits](#credits).

## Features

**Accounts and authentication**

- Sign-up with email OTP verification, sign-in, and JWT sessions (access + refresh tokens).
- Forgot password and reset after OTP verification.
- Account deletion flow with OTP confirmation.

**Profile and personal settings**

- Display name, username, avatar, and password changes.
- Privacy settings (who can DM you, friend request policy).
- Notification preferences: desktop, sound, per-server mute.

**Servers and invites**

- Create, edit, and delete servers; icon, banner, and description.
- Invite links with a preview before joining; server templates for quick setup.
- Transfer ownership, leave server, member list, unread hints per server.

**Channel structure**

- **Categories** to group channels; create, rename, delete, reorder.
- **Text channels**: name, topic, ordering, optional per-channel permission overrides.
- **Voice channels**: group calls with mic / deafen / camera / screen share over WebRTC, volume controls (master and per-participant), noise suppression with a mic test, a soundboard and a connection check.

**Text chat**

- Send, edit, and delete messages; replies, emoji reactions, pins and pinned list.
- Read state and paginated history.
- @mentions, basic Markdown, link previews, attachments (stored locally or in Cloudflare R2 / any S3 bucket).
- In-server message search.

**Friends and direct messages**

- Find users, friend requests, friend list.
- DM conversations: list, send messages, real-time updates over sockets.

**Roles, permissions, and moderation**

- Server roles with permission bitfields; optional overrides per channel.
- Kick, ban, and mute where allowed; ban list and audit log.

**Real-time and UX**

- Socket.IO rooms for servers, channels, and DMs; typing indicators; presence (online, idle, do not disturb, invisible).
- In-app notification inbox.
- Dark UI, responsive layout, list virtualization where needed, keyboard shortcuts.

## Requirements

- Node.js 24+
- MongoDB (local or Atlas connection string)
- Optional: a Cloudflare R2 (or other S3) bucket for uploads in production, see [docs/storage.md](docs/storage.md)
- Optional: a free Sentry account for error reports, see [docs/monitoring.md](docs/monitoring.md)

## Local setup

Install the repo-level tools once from the project root. This turns on the pre-commit hook (see
"Code quality" below):

```bash
npm install
```

Then each app:

```bash
cd server
npm install
cp .env.example .env
```

Edit `server/.env`: MongoDB URI, JWT secrets, storage settings, and any other variables described in `.env.example`.

```bash
cd client
npm install
cp .env.example .env
```

Set the API base URL in `client/.env` if it differs from the default.

## Run in development

Use two terminals:

```bash
# Terminal 1
cd server
npm run dev

# Terminal 2
cd client
npm run dev
```

- Client: http://localhost:5173  
- API: http://localhost:5000 (port may differ based on `server/.env`)

## Code quality

Both apps use ESLint (bugs) and Prettier (formatting), with one shared `.prettierrc.json` at the root.
Inside `client/` or `server/`:

| Command | What it does |
| --- | --- |
| `npm run lint` | ESLint; `npm run lint:fix` also applies safe fixes |
| `npm run format` | Prettier rewrites files; `npm run format:check` only reports |
| `npm run typecheck` | TypeScript without emitting files |
| `npm test` | Server only: Jest (integration tests need MongoDB, see `server/tests/README.md`) |

**Before each commit** a Git hook (Husky + lint-staged) runs ESLint `--fix` and Prettier on the staged
files only. A lint error that can't be fixed automatically stops the commit and prints why. Type-checks
and tests are left to CI because they take longer.

**On every pull request and push to `main` / `develop`**, GitHub Actions (`.github/workflows/ci.yml`)
runs lint, type-check, format check and build for the client, and the same plus the full test suite
(against MongoDB and Redis services) for the server, on Node 24 like the Docker images.

## Docker (optional)

From the repository root:

```bash
cp .env.docker.example .env.docker
```

Fill in real values in `.env.docker`, then:

```bash
docker compose up --build
```

Stop: `docker compose down`. For production-style overrides:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

To run two servers side by side (Redis carries events between them, one can be updated or die while the other
keeps going), add `-f docker-compose.scale.yml` and set `REDIS_PASSWORD`.

On a real server, add `-f docker-compose.https.yml` as well: Caddy gets the certificate for the address in
`CLIENT_URL` and serves HTTPS and HTTP/2. Set `TRUST_PROXY=2`.

The production stack also backs up the database once a day, see [docs/backup.md](docs/backup.md).
The web app is served with a Content-Security-Policy; outside services it talks to must be listed, see [docs/security.md](docs/security.md).
Terms of Service, Privacy Policy, the 16+ age rule and account deletion are described in [docs/legal.md](docs/legal.md); fill in its placeholders before opening Camp to the public.
Camp Plus (limits, how it works, giving it by hand) is described in [docs/plus.md](docs/plus.md); the demo payment integration (payOS, VNPAY, PayPal) in [docs/payments.md](docs/payments.md).

## Project structure

```text
campp/
├── .github/
│   └── workflows/          # CI (e.g. Docker image build and push)
├── client/                 # React SPA (Vite)
│   ├── src/
│   │   ├── components/     # UI: layout/, ui/, dm/, voice/
│   │   ├── hooks/
│   │   ├── pages/
│   │   ├── services/       # api/, socket/, voice/ (WebRTC)
│   │   ├── stores/         # Zustand state
│   │   ├── styles/
│   │   ├── types/
│   │   ├── utils/
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── Dockerfile
│   ├── index.html
│   ├── nginx.conf          # Used in containerized static serving
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── server/                 # Express API + Socket.IO
│   ├── src/
│   │   ├── config/         # env, database, upload kinds, templates
│   │   ├── controllers/
│   │   ├── middleware/
│   │   ├── models/
│   │   ├── routes/
│   │   ├── services/
│   │   ├── socket/
│   │   │   └── handlers/   # message, DM, presence, voice
│   │   ├── utils/
│   │   ├── validators/
│   │   ├── app.ts
│   │   └── server.ts
│   ├── tests/              # Jest (unit and integration)
│   ├── Dockerfile
│   ├── package.json
│   └── tsconfig.json
├── docker-compose.yml
├── docker-compose.prod.yml
├── docker-compose.scale.yml   # Two servers and Redis
└── README.md
```

## Tech stack

- Frontend: React, TypeScript, Vite, Tailwind CSS, Zustand, Socket.IO client
- Backend: Node.js, Express, TypeScript, Socket.IO, MongoDB, Mongoose, Redis (optional, for more than one server)
- Auth: JWT (access + refresh)
- Voice: WebRTC
- Media: local disk or S3-compatible storage (Cloudflare R2), sharp for images
- Icons: [Phosphor](https://phosphoricons.com)
- Font: [Be Vietnam Pro](https://github.com/bettergui/BeVietnamPro), served by the app itself
- Emoji: [Twemoji](https://github.com/jdecked/twemoji) graphics with [emojibase](https://emojibase.dev) data, bundled at build time by `client/scripts/build-emoji.mjs`

## Disclaimer

- **Purpose.** Camp is a personal portfolio project for learning and demonstration. It is not run as a business and is not meant to make money.
- **Camp Plus and payments.** The paid plan and the payOS, VNPAY and PayPal code show how a payment flow can be built. They are not an offer to sell anything. Demo copies run the providers' sandbox mode (`PAYMENT_SANDBOX=true`), where no real money moves.
- **No affiliation.** Camp is an independent project. Its features are similar to those of other chat apps such as Discord, but it is not affiliated with, endorsed by or sponsored by Discord Inc. or any other company, and it does not include their logos or artwork.
- **No warranty.** The project is provided as is, without any warranty.

If you own something used here and believe it should be credited differently or removed, please open an issue on this repository and it will be dealt with promptly.

## Credits

Third-party work keeps its own license:

| What | Made by | License |
| --- | --- | --- |
| Emoji graphics (Twemoji) | Twitter, Inc. and other contributors | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Emoji data (emojibase) | Miles Johnson | [MIT](https://github.com/milesj/emojibase/blob/master/LICENSE) |
| Icons (Phosphor) | Phosphor Icons | [MIT](https://github.com/phosphor-icons/react/blob/master/LICENSE) |
| Font (Be Vietnam Pro) | The Be Vietnam Pro Project Authors | [SIL Open Font License 1.1](client/src/assets/fonts/OFL.txt) |

The soundboard sounds are generated in code, so no audio files are used. Libraries installed from npm are listed in each `package.json` and keep their own licenses.
