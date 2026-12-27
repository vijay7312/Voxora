import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // Declare your Neon services here
  auth: false,
  aiGateway: true,
  functions: {
    api: {
      name: "Matrix admissions API",
      source: "./functions/api.ts",
      env: {
        CLERK_SECRET_KEY: {
          value: process.env.CLERK_SECRET_KEY,
          required: true,
        },
        APP_ORIGIN: {
          value: process.env.APP_ORIGIN,
          required: false,
        },
        DOGRAH_API_KEY: {
          value: process.env.API,
          required: true,
        },
        DOGRAH_TRIGGER_URL: {
          value: process.env.DOGRAH_TRIGGER_URL,
          required: true,
        },
        CLOUDFLARE_ACCOUNT_ID: {
          value: process.env.CLOUDFLARE_ACCOUNT_ID,
          required: true,
        },
        R2_ACCESS_KEY_ID: {
          value: process.env.R2_ACCESS_KEY_ID,
          required: true,
        },
        R2_SECRET_ACCESS_KEY: {
          value: process.env.R2_SECRET_ACCESS_KEY,
          required: true,
        },
        R2_BUCKET_NAME: {
          value: process.env.R2_BUCKET_NAME,
          required: true,
        },
        R2_ENDPOINT: {
          value: process.env.R2_ENDPOINT,
          required: true,
        },
        DOGRAH_WEBHOOK_SECRET: {
          value: process.env.DOGRAH_WEBHOOK_SECRET,
          required: false,
        },
        GEMINI_API_KEY: {
          value: process.env.GEMINI_API_KEY,
          required: false,
        },
      },
    },
  },
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      // Default branch: no overrides, uses project defaults
      return {};
    }
    if (!branch.exists) {
      // New non-default branches: auto-expire
      // Run `neon checkout <name>` to create a new branch with these settings
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});
