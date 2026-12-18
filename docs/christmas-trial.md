# Christmas trial schedule

Christmas Mode uses the production deployment variable `CHRISTMAS_TRIAL_START_AT` as its single activation instant. Set it only in the Vercel **Production** environment, in UTC, using the exact ISO form `YYYY-MM-DDTHH:mm:ss.sssZ` (for example, `2026-12-18T14:30:00.000Z`). The example is illustrative; it is not a release timestamp.

## Production activation procedure

1. Choose the production cutover instant with the release owner and record the exact UTC instant from the production release schedule. Do not estimate or backdate it.
2. Add `CHRISTMAS_TRIAL_START_AT` to the Vercel Production environment before creating the release deployment. Keep it absent from Development and Preview.
3. Deploy the release and verify it is Ready before the configured instant. At that instant, every client receives the same state from `/api/seasonal/christmas-trial`; tenant settings and user preferences cannot change it.
4. The API derives `expiresAt` as `startAt + 86,400,000 ms`. It returns an uncached server timestamp with each response. Clients refresh on navigation, focus, visibility changes, and every 30 seconds, then use a monotonic timer to remove seasonal root attributes at expiry without a refresh.

If the release will not be Ready before the configured instant, stop and coordinate a new release instant. Changing a Vercel environment variable requires a new deployment; never edit the timestamp to restart an active or expired trial. Leave the value unchanged after expiry. `lockedOut` remains true once the 24-hour window has passed, so the December calendar cannot activate the mode again. Remove the variable after the current calendar year before preparing a new trial in a later year.

When a schedule needs to be presented to a person, format its UTC instant in `Africa/Cairo`; schedule comparisons remain UTC. The application currently does not display the activation or expiration timestamps.

If the variable is missing, invalid, or the deployment is not a Vercel Production deployment, Christmas Mode remains off. This is intentional; the actual activation instant must come from the release owner.
