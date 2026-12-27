# Voxora AI Calling Dashboard

Responsive React dashboard for Voxora's outbound admissions workflow. The interface uses a focused visual style with a subtle dot-grid texture.

## Run locally

```sh
npm install
npm run dev
```

Set `VITE_CLERK_PUBLISHABLE_KEY` for Clerk sign-in and `VITE_NEON_FUNCTION_URL` to the deployed Neon Function URL to enable the connected dashboard. Without a Clerk key, the app runs in prototype mode with a role switcher. Clerk's `publicMetadata.role` supports `staff`, `owner`, and `admin`; the server verifies the role for protected operations.

## Neon setup

The Neon Function API and initial SQL migration are in place, but the Function must be deployed before the frontend can use Neon. Keep server secrets out of `VITE_*` variables.

1. Keep Clerk's server secret as `CLERK_SECRET_KEY` and the exact browser origin(s) as comma-separated `APP_ORIGIN` values in the existing local `.env` (for example, `https://dashboard.example.com`). If unset, the API only allows local Vite origins.
2. Pull the production branch's database URLs into the ignored `.env.local` without changing `.env`:

   ```sh
   neon env pull --file .env.local --service postgres
   ```

3. Apply and verify the additive migration:

   ```sh
   npm run db:migrate
   ```

4. Review the infrastructure plan, then deploy the Function from the existing `.env`:

   ```sh
   neon config plan --env .env
   neon deploy --env .env --no-env-pull
   ```

5. Set `VITE_NEON_FUNCTION_URL` to the deployed `api` Function URL in a local Vite env file, then restart Vite and run `npm run build`.

The API persists imported student records, upload history, campaign drafts, classifications, and follow-up status. Imports are capped at 2,000 rows and revalidated on the server. All data routes require a verified Clerk session; owner summary access is restricted to `owner` and `admin`. The API does not start outbound calls.

## Prototype and integration boundaries

- Production student, call, and campaign datasets start empty; no fabricated calling outcomes, usage, billing, or infrastructure health are shown.
- Synthetic presentation records use non-callable phone placeholders, have no call history, and stay in browser memory only. `matrix-demo-students.csv` is intentionally invalid for import.
- Campaigns are drafts only. Dograh/VoiceLink calling, n8n workflows, opt-out enforcement for live campaigns, and duplicate-call prevention are not connected.
- Cloudflare R2 recording storage and permission-checked playback/download URLs are not connected. Audio remains unavailable until a private storage integration is implemented.
- Clerk's client-side role only controls navigation. Authorization is enforced by the API, not by hiding dashboard controls.
- `.env` and `.env.local` are ignored by Git. Never paste or commit secret values.
