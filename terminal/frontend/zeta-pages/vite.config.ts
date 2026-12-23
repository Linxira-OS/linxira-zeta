import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { pagesProxyCandidates, resolvePagesProxyTarget } from "./devProxy";

const root = path.dirname(fileURLToPath(import.meta.url));

/**
 * Standalone Team/Rooms bundle.
 *
 * `@linxiraos/pages-contract` stays the import specifier in the moved pages;
 * it resolves to the local contract subset so nothing here reaches into
 * web-app or packages/* source.
 *
 * The dev server port/proxy are environment-driven so the isolated dev
 * launcher can run live pages beside an installed Zeta without hitting its
 * gateway or sharing its browser origin. In `serve` mode the proxy target is
 * resolved against the live identity (env override first, then the registered
 * dev serve), so a dev serve on a non-default port still receives `/api`.
 */
const configuredPort = Number.parseInt(process.env.ZETA_PAGES_DEV_PORT ?? "", 10);
const pagesPort =
	Number.isInteger(configuredPort) && configuredPort > 0 && configuredPort <= 65535 ? configuredPort : 7008;

export default defineConfig(async ({ command }) => {
	const proxyTarget =
		command === "serve" && typeof fetch === "function"
			? await resolvePagesProxyTarget(process.env, { fetchImpl: fetch, timeoutMs: 500 })
			: (pagesProxyCandidates(process.env)[0]?.target ?? "http://127.0.0.1:43143");
	return {
		root,
		base: "/zeta-pages/",
		publicDir: false,
		resolve: {
			alias: {
				"@linxiraos/pages-contract": path.resolve(root, "contract/index.ts"),
			},
		},
		build: {
			outDir: path.resolve(root, "../../dist/zeta-pages"),
			emptyOutDir: true,
			sourcemap: false,
		},
		server: {
			host: "127.0.0.1",
			port: pagesPort,
			strictPort: true,
			proxy: {
				"/api": { target: proxyTarget, changeOrigin: false, ws: true },
				"/health": { target: proxyTarget, changeOrigin: false },
			},
		},
	};
});
