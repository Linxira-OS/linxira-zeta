/**
 * One navigation and page-ownership model for the external pages.
 *
 * The same bundle serves every page from `/zeta-pages/*`, `/pages/*` and the
 * short direct entries; each route names its owning Zeta surface and its
 * bilingual label once. `App` renders navigation from this table and the route
 * helpers below keep the mounted prefixes working.
 */
export type PageRoute =
	| "home"
	| "resume"
	| "team"
	| "rooms"
	| "im"
	| "models"
	| "board"
	| "plugins"
	| "settings"
	| "remote";

/**
 * Owning Zeta domain for a page; drives navigation grouping and guidance.
 * Session history is a workspace surface (the same store the TUI `/resume`
 * picker reads), not a Team feature, so it gets its own owner.
 */
export type PageOwner =
	| "team"
	| "sessions"
	| "rooms"
	| "im"
	| "board"
	| "models"
	| "plugins"
	| "settings"
	| "remote";

export interface PageLabel {
	/** Existing terminal dictionary key when one already owns the copy. */
	readonly key?: string;
	readonly zh: string;
	readonly en: string;
}

export interface PageDefinition {
	readonly route: PageRoute;
	readonly owner: PageOwner;
	/** Direct short path served by `zetacode serve`. */
	readonly path: string;
	readonly label: PageLabel;
	/** Every external page is hosted by Serve, never a standalone process. */
	readonly host: "serve";
	readonly requiresHost: boolean;
	readonly group: "team" | "workspace";
}

export const PAGE_DEFINITIONS: readonly PageDefinition[] = [
	{
		route: "home",
		owner: "team",
		path: "/home",
		label: { key: "teamPages.nav.home", zh: "团队主页", en: "Team Home" },
		host: "serve",
		requiresHost: true,
		group: "team",
	},
	{
		route: "resume",
		owner: "sessions",
		path: "/resume",
		label: { key: "resumePage.nav", zh: "会话续接", en: "Resume" },
		host: "serve",
		requiresHost: true,
		group: "team",
	},
	{
		route: "team",
		owner: "team",
		path: "/team",
		label: { key: "teamPages.nav.team", zh: "团队关系图", en: "Team graph" },
		host: "serve",
		requiresHost: true,
		group: "team",
	},
	{
		route: "rooms",
		owner: "rooms",
		path: "/rooms",
		label: { key: "teamPages.nav.rooms", zh: "房间", en: "Rooms" },
		host: "serve",
		requiresHost: true,
		group: "team",
	},
	{
		route: "im",
		owner: "im",
		path: "/im",
		label: { key: "teamWorkspace.im", zh: "IM 聊天", en: "IM chat" },
		host: "serve",
		requiresHost: true,
		group: "team",
	},
	{
		route: "models",
		owner: "models",
		path: "/models",
		label: { zh: "模型", en: "Models" },
		host: "serve",
		requiresHost: true,
		group: "workspace",
	},
	{
		route: "board",
		owner: "board",
		path: "/board",
		label: { key: "board.nav", zh: "看板", en: "Board" },
		host: "serve",
		requiresHost: true,
		group: "workspace",
	},
	{
		route: "plugins",
		owner: "plugins",
		path: "/plugins",
		label: { key: "plugins.nav", zh: "插件", en: "Plugins" },
		host: "serve",
		requiresHost: true,
		group: "workspace",
	},
	{
		route: "settings",
		owner: "settings",
		path: "/settings",
		label: { key: "settings.nav", zh: "设置", en: "Settings" },
		host: "serve",
		requiresHost: true,
		group: "workspace",
	},
	{
		route: "remote",
		owner: "remote",
		path: "/remote",
		label: { key: "remote.hosts.nav", zh: "远程主机", en: "Remote hosts" },
		host: "serve",
		requiresHost: true,
		group: "workspace",
	},
];

/**
 * Same-origin Stats dashboard link in the App navigation. Stats is a separate
 * Serve surface (`/stats/`), not a zeta-pages route, so it stays an anchor
 * outside `PAGE_DEFINITIONS`.
 */
export const STATS_NAV_LINK = {
	href: "/stats/",
	label: { key: "teamPages.nav.stats", zh: "统计", en: "Stats" },
} as const;

const PAGE_BY_ROUTE = new Map<PageRoute, PageDefinition>(PAGE_DEFINITIONS.map(definition => [definition.route, definition]));

/** Definition for a route; unknown routes fall back to Team Home. */
export function pageDefinition(route: PageRoute): PageDefinition {
	return PAGE_BY_ROUTE.get(route) ?? PAGE_DEFINITIONS[0]!;
}

/** Owning Zeta domain for a route. */
export function pageOwner(route: PageRoute): PageOwner {
	return pageDefinition(route).owner;
}

export function pageRouteFromPath(pathname: string): PageRoute {
	const withoutMount =
		pathname === "/zeta-pages" || pathname.startsWith("/zeta-pages/")
			? pathname.slice("/zeta-pages".length)
			: pathname === "/pages" || pathname.startsWith("/pages/")
				? pathname.slice("/pages".length)
				: pathname;
	const normalized = withoutMount.replace(/\/+$/u, "") || "/";
	for (const definition of PAGE_DEFINITIONS) {
		if (normalized === definition.path) return definition.route;
	}
	return "home";
}

/** The URL to push for `route`, keeping the mount the page was opened under. */
export function pagePathFor(route: PageRoute, pathname: string): string {
	const definition = pageDefinition(route);
	const prefix =
		pathname === "/pages" || pathname.startsWith("/pages/")
			? "/pages"
			: pathname === "/zeta-pages" || pathname.startsWith("/zeta-pages/")
				? "/zeta-pages"
				: "";
	if (prefix !== "") return `${prefix}${definition.path}`;
	return definition.path;
}
