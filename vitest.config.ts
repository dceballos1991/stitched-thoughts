import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      // ST2 temporary (strands round): ST1's src/ui/thread-diagram lands in
      // parallel; until it merges, tests resolve it to ST2's fixture stub.
      // Delete this entry when ST1 lands.
      {
        find: "@/ui/thread-diagram",
        replacement: fileURLToPath(
          new URL("./src/features/reading/strands/__fixtures__/thread-diagram-stub.tsx", import.meta.url),
        ),
      },
      { find: "@", replacement: fileURLToPath(new URL("./src", import.meta.url)) },
    ],
  },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"], passWithNoTests: true, setupFiles: ["src/test/setup.ts"] },
});
