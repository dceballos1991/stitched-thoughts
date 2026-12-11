import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const simOnly = { group: ["@/sim", "@/sim/*", "**/sim/*"], message: "Fake code stays in src/sim. Only src/app/providers.tsx wires it in." };
const uiSdkOnly = { group: ["@ui-sdk/*"], message: "Use the themed components in @/ui. Only src/ui may import @ui-sdk." };

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  { files: ["src/**"], rules: { "no-restricted-imports": ["error", { patterns: [simOnly, uiSdkOnly] }] } },
  { files: ["src/ui/**"], rules: { "no-restricted-imports": ["error", { patterns: [simOnly] }] } },
  { files: ["src/sim/**"], rules: { "no-restricted-imports": ["error", { patterns: [uiSdkOnly] }] } },
  { files: ["src/app/providers.tsx"], rules: { "no-restricted-imports": ["error", { patterns: [uiSdkOnly] }] } },
  { files: ["src/domain/**"], rules: { "no-restricted-imports": ["error", { patterns: [simOnly, uiSdkOnly, { group: ["react", "@/data/*", "@/ui/*", "@/features/*"], message: "domain is pure" }] }] } },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);
