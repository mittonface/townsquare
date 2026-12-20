# Voice and video with LiveKit Cloud

Voice and video run on a [LiveKit](https://livekit.io/) server, which
browsers reach over UDP (and TCP/TURN as a fallback). A PaaS can't expose
that well, and a home connection behind CGNAT can't at all, so for those
the simplest option is [LiveKit Cloud](https://cloud.livekit.io/), LiveKit's
hosted service. The other option is LiveKit on a separate machine with a
public IP (for example the Compose stack's `voice` profile on a small VPS,
[`deploy/compose/README.md`](../compose/README.md)); the settings below are
the same, with that server's address, key and secret.

Nothing else changes: the game server mints the tokens, decides who hears
whom, and checks the room; LiveKit only carries the media. This is
best effort, like the PaaS examples: production runs its own LiveKit, and
CI tests voice against a local one.

## Set it up

1. **Create a project** at [cloud.livekit.io](https://cloud.livekit.io/).
   Its URL looks like `wss://<project>.livekit.cloud`.
2. **Create an API key** (Settings > API keys). Keep the secret private: it
   signs every token.
3. **Set the three variables** on the game server (Fly: `fly secrets set`;
   Render: the service's Environment):

   ```shell
   LIVEKIT_URL=wss://<project>.livekit.cloud
   LIVEKIT_API_KEY=<key>
   LIVEKIT_API_SECRET=<secret>
   ```

   All three or none. With them, the app shows voice; the site's
   Content-Security-Policy allows `LIVEKIT_URL`'s origin by itself.
4. **Point the webhook at the game server** (Settings > Webhooks > Create
   new webhook):

   - URL: `https://<your site>/livekit/webhook`
   - Signing API key: **the same key** as `LIVEKIT_API_KEY` (the server
     rejects webhooks signed with any other key, with 401).

   The server uses the `participant_joined` and `track_published` events
   to remove, at once, anyone who may not be in a room or publish a camera.
   Without the webhook, a sweep every 20 seconds does the same, just later.
   The dashboard's **Send a test event** should reach the server (a test
   event for a room the server doesn't know is ignored).
5. **Check it**: `node index.js --check-config` in the server's container
   (see each platform's README) calls LiveKit's API with your key and secret
   and reports whether it works. Then join a game and press the voice
   button.

## What is different from running your own

- **Features**: the same. The server uses LiveKit's standard API (room
  tokens with per-source publish grants, hidden participants for
  spectators, `ListRooms`, `ListParticipants`, `RemoveParticipant`,
  `UpdateParticipant`, `DeleteRoom`) and webhooks, all of which LiveKit
  Cloud has. Privacy (who hears whom) is enforced by each speaker's track
  permissions inside LiveKit, as on a self-hosted server.
- **Noise suppression**: the app does its own in the browser (RNNoise,
  switchable in the settings). It doesn't use LiveKit Cloud's Krisp
  filters, and needs nothing from LiveKit for it.
- **Networking**: LiveKit Cloud provides TURN (including over TLS on 443)
  and picks a region near each client, so players on strict networks
  connect without any ports of your own. Media goes through LiveKit's
  servers, not yours.
- **API calls**: the server lists rooms every 20 seconds while running (the
  voice sweep), whether or not anyone is in voice.
- **What LiveKit sees**: room names are the session names; participant
  identities are account ids (random ids, no names or emails) for
  storytellers and players, and throwaway listener ids for spectators.
  Tokens carry no display names.

## Cost

LiveKit Cloud bills by participant minutes (each person connected to a
room, speaking or listening, counts) and data transfer, with a free tier.
When this was written (December 2026) the free "Build" plan included
5,000 WebRTC minutes and 50 GB of downstream transfer a month, and the first
paid plan started at USD 50 a month; check
[livekit.io/pricing](https://livekit.io/pricing) for current terms.

For scale: a 3-hour game with 15 people in voice is about 15 x 180 = 2,700
participant minutes, so the free tier covers roughly one or two such games
a month. Cameras add a lot of transfer (see
[sizing](../../docs/operations.md#sizing-and-cost)). For regular games, a
small VPS running LiveKit (USD 5 to 25 a month, no per-minute charge) is
usually cheaper.
