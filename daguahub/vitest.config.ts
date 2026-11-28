import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["apps/**/src/**/*.{test,spec}.{ts,tsx,js}", "packages/**/src/**/*.{test,spec}.{ts,tsx,js}", "tests/**/*.{test,spec}.{ts,tsx,js}"],
  },
});
