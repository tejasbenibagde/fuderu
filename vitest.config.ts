// vitest.config.ts

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: ["node_modules", "dist", "apps/**", "docs/**", "playground/**"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      include: ["src/**/*.*"],
    },
    environment: "jsdom",
  },
});
