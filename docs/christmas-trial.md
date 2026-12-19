# Christmas trial schedule

Christmas Mode has two production schedules, both gated to Vercel Production (`VERCEL_ENV=production`):

- **Seasonal window:** active automatically from **Jan 1 00:00 to Jan 21 23:59:59 Africa/Cairo** (New Year's Day through Coptic Christmas Jan 7 plus 14 days). It expires at **Jan 22 00:00 Africa/Cairo** (`2027-01-21T22:00:00.000Z`). The seasonal phases follow the same Cairo calendar: `christmas_wonderland` Dec 25–Jan 1, `coptic_nativity` Jan 2–7, `extended_winter` Jan 8–21, then default from Jan 22.
- **Optional 24-hour trial:** controlled by the production deployment variable `CHRISTMAS_TRIAL_START_AT`. Set it only in the Vercel **Production** environment, in UTC, using the exact ISO form `YYYY-MM-DDTHH:mm:ss.sssZ` (for example, `2026-12-18T14:30:00.000Z`). The example is illustrative; it is not a release timestamp.

When the trial overlaps the seasonal window, the state stays enabled until the later of the two end instants (`max(trial end, Jan 22 00:00 Cairo)`). Non-production deployments and the public landing and policy routes never receive the seasonal state. The church directory, authentication, registration, and offline application screens use the same seasonal presentation as the signed-in workspace.

## Production activation procedure

1. Choose the production cutover instant with the release owner and record the exact UTC instant from the production release schedule. Do not estimate or backdate it.
2. Add `CHRISTMAS_TRIAL_START_AT` to the Vercel Production environment before creating the release deployment. Keep it absent from Development and Preview.
3. Deploy the release and verify it is Ready before the configured instant. At that instant, every client receives the same state from `/api/seasonal/christmas-trial`; tenant settings and user preferences cannot change it.
4. The API derives `expiresAt` from the active schedule: `startAt + 86,400,000 ms` for the trial, Jan 22 00:00 Cairo for the seasonal window, or the later of the two when both are active. It returns an uncached server timestamp with each response. Clients refresh on navigation, focus, visibility changes, and every 60 seconds, then use a monotonic timer to remove seasonal root attributes at expiry without a refresh.

If the release will not be Ready before the configured instant, stop and coordinate a new release instant. Changing a Vercel environment variable requires a new deployment; never edit the timestamp to restart an active or expired trial. Leave the value unchanged after expiry. `lockedOut` remains true once the 24-hour window has passed, so the December calendar cannot activate the mode again. Remove the variable after the current calendar year before preparing a new trial in a later year.

When a schedule needs to be presented to a person, format its UTC instant in `Africa/Cairo`; schedule comparisons remain UTC. The application currently does not display the activation or expiration timestamps.

If the variable is missing or invalid, the optional trial does not run; outside the Jan 1–21 Cairo seasonal window and on non-production deployments, Christmas Mode remains off. The seasonal window needs no environment variable, while any out-of-season activation instant must come from the release owner via `CHRISTMAS_TRIAL_START_AT`.
