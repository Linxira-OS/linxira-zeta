import * as fs from "node:fs/promises";

// Clean dist
await fs.rm("./dist/client", { recursive: true, force: true });

// Bundle the React app. CSS imported from TSX modules is emitted alongside as index.css.
console.log("Building dashboard client...");
const result = await Bun.build({
	entrypoints: ["./src/client/index.tsx"],
	outdir: "./dist/client",
	minify: true,
	naming: "[dir]/[name].[ext]",
});

if (!result.success) {
	console.error("Build failed");
	for (const message of result.logs) {
		console.error(message);
	}
	process.exit(1);
}

// Shared theme preference contract (document/agents/surface/design-tokens.md).
const THEME_STORAGE_KEY = "zeta.theme";
const LEGACY_THEME_STORAGE_KEY = "zeta-stats-theme";

// The inline script applies the persisted theme before first paint (no flash),
// migrating the legacy Stats key once on this origin.
const indexHtml = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="color-scheme" content="dark light">
    <title>zeta stats</title>
    <script>
      (function () {
        try {
          var key = "${THEME_STORAGE_KEY}";
          var legacyKey = "${LEGACY_THEME_STORAGE_KEY}";
          var stored = localStorage.getItem(key);
          if (stored !== "light" && stored !== "dark" && stored !== "system") {
            var legacy = localStorage.getItem(legacyKey);
            if (legacy === "light" || legacy === "dark" || legacy === "system") {
              stored = legacy;
              try {
                localStorage.setItem(key, legacy);
                localStorage.removeItem(legacyKey);
              } catch (migrationError) {}
            } else {
              stored = null;
            }
          }
          var preference = stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
          var system = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
          var theme = preference === "system" ? system : preference;
          var root = document.documentElement;
          root.dataset.theme = theme;
          root.dataset.themePreference = preference;
          root.style.colorScheme = theme;
          var meta = document.querySelector('meta[name="color-scheme"]');
          if (meta) meta.setAttribute("content", theme === "dark" ? "dark light" : "light dark");
        } catch (e) {}
      })();
    </script>
    <link rel="stylesheet" href="./index.css">
    <link rel="icon" type="image/x-icon" href="./favicon.ico">
</head>
<body>
    <div id="root"></div>
    <script src="./index.js" type="module"></script>
</body>
</html>`;

// Static asset the bundler never emits; copied beside index.css so the on-disk client and the embedded archive both serve it.
await fs.copyFile("./src/client/favicon.ico", "./dist/client/favicon.ico");

await Bun.write("./dist/client/index.html", indexHtml);

console.log("Build complete");
