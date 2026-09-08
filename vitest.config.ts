import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins:[react()],
  test:{
    environment:"node",
    globals:true,
    globalSetup:["tests/globalSetup.ts"],
    setupFiles:["tests/setup.ts"],
    include:["tests/**/*.test.ts","tests/**/*.test.tsx","src/**/*.test.ts"],
    testTimeout: 15000,
  },
});
