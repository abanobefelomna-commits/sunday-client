# Super Admin account recovery

The Super Admin is a single credential in `super_admin_credentials`; it has no
registered or verified recovery email. The tenant OTP/Resend password-reset
flow does not apply to this platform account. Do not add an email, create a
second account, edit the password hash directly, or invoke the public first-time
setup API to recover it. The trusted recovery link uses `/super-admin/setup`.

## Trusted-operator recovery

An authorized operator must independently verify the account owner's identity
and obtain explicit approval before touching the intended runtime/database.
Never perform this procedure against Production without that separate approval.

1. Apply `db/platform/012_super_admin_recovery_tokens.sql` through the normal
   platform migration process. This migration is not applied by this procedure.
2. In the trusted runtime, set `PLATFORM_DATABASE_URL`, `APP_BASE_URL`,
   `SUPER_ADMIN_RECOVERY_TARGET_DATABASE` to the verified database name,
   `SUPER_ADMIN_RECOVERY_ENVIRONMENT=test` for a disposable database, or
   `SUPER_ADMIN_RECOVERY_ENVIRONMENT=production` for Production,
   `SUPER_ADMIN_RECOVERY_TTL_MINUTES` (optional, 15–30; default 20), and
   `SUPER_ADMIN_RECOVERY_APPROVAL=ISSUE_PRODUCTION_SUPER_ADMIN_RECOVERY_LINK`
   for Production.
   Do not add these values to source control or print the database URL.
3. After independently confirming the exact target and authorization, run:

   ```powershell
   npm run super-admin:issue-recovery-link -- --confirm-authorized-database-recovery
   ```

4. The command prints the selected environment/database name, confirms exactly
   one existing singleton, stores one SHA-256
   token hash for its credential ID, replaces any earlier outstanding token,
   and audits issuance without storing the raw token. Deliver the emitted link
   only to the independently verified owner over a trusted private channel.
   Treat terminal output as a secret; do not paste it into tickets or logs.
5. The owner opens the link and sets a password that meets the existing Super
   Admin policy. The token is in the URL fragment, not sent in the initial HTTP
   request; the page removes it from browser history before use. Server-side
   consumption is atomic, single-use, and limited to the configured
   15–30-minute lifetime. The password is Argon2id-hashed, all active sessions
   are revoked, and the owner must sign in again.

The issuance command requires an explicit target environment, explicit
confirmation flag, and an exact target database name; Production additionally
requires explicit approval. It refuses to load local `.env` files or fall back
to a tenant database. Do not run it until the migration is applied and the
account owner has been verified.
