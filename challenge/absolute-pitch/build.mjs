import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const project = fileURLToPath(new URL("./", import.meta.url));
const output = new URL("./dist/index.html", import.meta.url);
const css = (await readFile(new URL("./client/styles.css", import.meta.url), "utf8"))
  .replace(/^@import "tailwindcss";\s*/, "");
const icon = await readFile(new URL("./client/favicon.svg", import.meta.url));
const licenses = await Promise.all(["react", "react-dom", "scheduler", "lucide-react"].map(async name =>
  `${name}\n${await readFile(new URL(`./node_modules/${name}/LICENSE`, import.meta.url), "utf8")}`));
const { outputFiles } = await build({
  absWorkingDir: project,
  entryPoints: ["client/main.tsx"],
  bundle: true,
  format: "iife",
  target: ["chrome105", "firefox105", "safari16"],
  jsx: "automatic",
  minify: true,
  legalComments: "inline",
  define: { "process.env.NODE_ENV": '"production"' },
  write: false,
});
const script = outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="MIDI 파일 속에서 빠진 음을 찾는 포렌식 CTF 문제입니다.">
  <link rel="icon" href="data:image/svg+xml;base64,${icon.toString("base64")}">
  <title>절대음감 테스트 | Perfect Pitch Challenge</title>
  <style>${css}</style>
</head>
<body>
  <div id="root"></div>
  <noscript>브라우저에서 자바스크립트를 켜면 테스트를 시작할 수 있습니다.</noscript>
  <script>${script}</script>
</body>
</html>
<!-- Third-party licenses\n${licenses.join("\n")}\n-->
`;
await mkdir(new URL("./dist/", import.meta.url), { recursive: true });
await writeFile(output, html);
