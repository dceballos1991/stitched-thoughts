// Fails if code outside src/styles uses raw design values instead of tokens.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const rules = [
  [/#[0-9a-fA-F]{3,8}\b/, "raw hex colour"],
  [/\b(oklch|rgb|rgba|hsl)\(/, "raw colour function"],
  [/\b[\w:-]+-\[[^\]]+\]/, "Tailwind arbitrary value like w-[13px]"],
  [/style=\{\{/, "inline style object"],
  [/font-family\s*:/, "raw font-family"],
];
const allow = [/^src\/styles\//, /^src\/app\/globals\.css$/, /^src\/app\/layout\.tsx$/];
const bad = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx?|css)$/.test(p) && !allow.some((r) => r.test(p))) {
      readFileSync(p, "utf8").split("\n").forEach((line, i) => {
        if (line.includes("tokens-ok")) return;
        for (const [re, why] of rules) if (re.test(line)) bad.push(`${p}:${i + 1}  ${why}\n    ${line.trim()}`);
      });
    }
  }
};
walk("src");
if (bad.length) {
  console.error(`check-tokens: ${bad.length} problem(s). Use tokens from src/styles/tokens.css.\n` + bad.join("\n"));
  process.exit(1);
}
console.log("check-tokens: ok");
