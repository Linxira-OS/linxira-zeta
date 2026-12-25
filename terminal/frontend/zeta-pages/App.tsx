/**
 * Standalone Team/Rooms/IM entry.
 *
 * Routes: `/` and `/home` open Team Home (the chat-app view); `/resume` opens
 * the read-only session history page; `/team` opens the active Team graph;
 * `/rooms` opens local rooms; `/im` opens the IM chat page; `/models` opens the
 * read-only model-control page; `/board` opens the user project board;
 * `/plugins` opens the plugin management page; `/settings` opens the shared web
 * Settings panel; `/remote` opens the read-only Remote SSH host inventory. The same route is recognized under the
 * `/zeta-pages` mount and the ADR-0101 `/pages` alias. The header also links to
 * the same-origin Stats dashboard at `/stats/`.
 * A `#zeta-pair=` fragment is consumed by `main.tsx` before this mounts.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { isLocale } from "../i18n";
import { hostErrorMessage } from "./hostError";
import { pickLocale, useI18n } from "./i18n";
import { BoardPage } from "./BoardPage";
import { ModelsPage } from "./ModelsPage";
import { PluginsPage } from "./PluginsPage";
import { RemoteHostsPage } from "./RemoteHostsPage";
import {
	PAGE_DEFINITIONS,
	STATS_NAV_LINK,
	pagePathFor,
	pageRouteFromPath,
	type PageRoute,
} from "./pageRoutes";
import { openAgentFromRail, ResumePage } from "./ResumePage";
import { RoomsPage } from "./RoomsPage";
import { SettingsPage } from "./SettingsPage";
import { SessionTabStrip } from "./TabStrip";
import { ImPage } from "./ImPage";
import { TeamPage } from "./TeamPage";
import { teamDemoRequested } from "./teamDemo";
import { TeamHomePage } from "./TeamHomePage";
import { installStepUpPrompt, PagesHttpError, type PagesWebClient } from "./client";
import {
	applyTheme,
	isThemePreference,
	readThemePreference,
	setThemePreference,
	type ThemePreference,
} from "./theme";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/pages.css";
import "./app.css";

type Phase = "connecting" | "ready" | "pair" | "error";

interface StepUpRequest {
	readonly resolve: (code: string | null) => void;
}

export function App({ client, pairCode }: { client: PagesWebClient; pairCode: string | null }) {
	const { t, locale, setLocale } = useI18n();
	const [phase, setPhase] = useState<Phase>("connecting");
	const [error, setError] = useState("");
	const [route, setRoute] = useState<PageRoute>(() => pageRouteFromPath(window.location.pathname));
	const [theme, setTheme] = useState<ThemePreference>(() => readThemePreference());
	const [pairDraft, setPairDraft] = useState("");
	const [pairBusy, setPairBusy] = useState(false);
	const [stepUp, setStepUp] = useState<StepUpRequest | null>(null);
	const [stepUpDraft, setStepUpDraft] = useState("");

	useEffect(() => {
		applyTheme(theme);
		if (theme !== "system" || typeof window.matchMedia !== "function") return;
		const media = window.matchMedia("(prefers-color-scheme: dark)");
		const onChange = () => applyTheme(theme);
		media.addEventListener?.("change", onChange);
		return () => media.removeEventListener?.("change", onChange);
	}, [theme]);

	useEffect(() => {
		if (typeof document === "undefined") return;
		document.documentElement.lang = locale;
		document.title = t("teamPages.title");
	}, [locale, t]);

	useEffect(() => {
		const onPopState = () => setRoute(pageRouteFromPath(window.location.pathname));
		window.addEventListener("popstate", onPopState);
		return () => window.removeEventListener("popstate", onPopState);
	}, []);

	useEffect(() => {
		return installStepUpPrompt(() => {
			const { promise, resolve } = Promise.withResolvers<string | null>();
			setStepUpDraft("");
			setStepUp({ resolve });
			return promise;
		});
	}, []);

	useEffect(() => {
		return client.onAuthLost(() => {
			// Revoked device or expired session: drop the old cookie-bound
			// transport before showing pairing, so a new code cannot reuse an
			// event socket attached to the previous identity.
			void client.reset();
			setPhase("pair");
			setError("");
		});
	}, [client]);

	useEffect(() => {
		if (phase !== "ready") return;
		// Rooms and IM can sit without a Pages query; a low-frequency bootstrap
		// notices a device revoke even when the user is only reading a transcript.
		const timer = setInterval(() => void client.bootstrap().catch(() => {}), 15_000);
		return () => clearInterval(timer);
	}, [client, phase]);

	const boot = useCallback(
		async (code?: string) => {
			setPhase("connecting");
			setError("");
			let pairingError: unknown;
			if (code !== undefined) {
				try {
					await client.pair(code);
				} catch (cause) {
					// A used/expired code is expected (60 s, single use). An already
					// valid cookie must still boot; bootstrap below decides.
					pairingError = cause;
				}
			}
			try {
				await client.bootstrap();
				setPhase("ready");
			} catch (cause) {
				if (cause instanceof PagesHttpError && (cause.status === 401 || cause.status === 403)) {
					setPhase("pair");
					setError(pairingError !== undefined ? hostErrorMessage(pairingError, t("teamPages.pair.failed")) : "");
					return;
				}
				setPhase("error");
				setError(hostErrorMessage(cause, t("teamPages.error.detail")));
			}
		},
		[client, t],
	);

	useEffect(() => {
		void boot(pairCode ?? undefined);
	}, [boot, pairCode]);

	const navigate = (next: PageRoute) => {
		const path = pagePathFor(next, window.location.pathname);
		if (window.location.pathname !== path) {
			window.history.pushState(null, "", path);
		}
		setRoute(next);
	};

	const submitPair = async () => {
		const code = pairDraft.trim();
		if (code === "") return;
		setPairBusy(true);
		try {
			await boot(code);
			setPairDraft("");
		} finally {
			setPairBusy(false);
		}
	};

	const closeStepUp = (code: string | null) => {
		const pending = stepUp;
		setStepUp(null);
		setStepUpDraft("");
		pending?.resolve(code);
	};

	const teamDemoActive =
		route === "team" && typeof window !== "undefined" && teamDemoRequested(window.location.search);
	// `?embed=rail` is the Agents section of an embedding shell (MyGo rail or a
	// mobile drawer): list-only, no page chrome, row clicks go to the host.
	const embedRail =
		route === "resume" &&
		typeof window !== "undefined" &&
		new URLSearchParams(window.location.search).get("embed") === "rail";

	const body = useMemo(() => {
		// The sample Team graph is fully local: keep it viewable when no Host is
		// paired/running (bootstrap still runs in the background for real mode).
		if (teamDemoActive) {
			return <TeamPage key="team-demo" client={client} />;
		}
		if (phase === "connecting") {
			return <div className="zp-center muted">{t("teamPages.loading")}</div>;
		}
		if (phase === "error") {
			const origin =
				typeof window !== "undefined" && window.location.origin && window.location.origin !== "null"
					? window.location.origin
					: "";
			return (
				<div className="zp-center">
					<div className="zp-card">
						<h1>{t("teamPages.error.title")}</h1>
						<p className="zp-error">{error}</p>
						{origin ? <p className="muted small mono">{origin}</p> : null}
						<div className="zp-actions">
							<button type="button" className="btn primary" onClick={() => void boot()}>
								{t("teamPages.error.retry")}
							</button>
						</div>
					</div>
				</div>
			);
		}
		if (phase === "pair") {
			return (
				<div className="zp-center">
					<div className="zp-card">
						<h1>{t("teamPages.pair.title")}</h1>
						<p>{t("teamPages.pair.detail")}</p>
						{error ? <p className="zp-error">{error}</p> : null}
						<label className="zp-field">
							<span>{t("teamPages.pair.code")}</span>
							<input
								className="zp-input"
								value={pairDraft}
								autoFocus
								spellCheck={false}
								placeholder={t("teamPages.pair.placeholder")}
								onChange={event => setPairDraft(event.target.value)}
								onKeyDown={event => {
									if (event.key === "Enter") void submitPair();
								}}
							/>
						</label>
						<div className="zp-actions">
							<button type="button" className="btn primary" onClick={() => void submitPair()} disabled={pairBusy}>
								{t("teamPages.pair.submit")}
							</button>
						</div>
					</div>
				</div>
			);
		}
		if (route === "home") return <TeamHomePage client={client} />;
		if (route === "resume")
			return (
				<ResumePage
					key="resume"
					client={client}
					variant={embedRail ? "rail" : "page"}
					onOpenAgent={embedRail ? openAgentFromRail : undefined}
				/>
			);
		if (route === "models") return <ModelsPage client={client} />;
		if (route === "plugins") return <PluginsPage client={client} />;
		if (route === "board") return <BoardPage client={client} />;
		if (route === "settings") return <SettingsPage client={client} />;
		if (route === "remote") return <RemoteHostsPage client={client} />;
		if (route === "rooms") return <RoomsPage client={client} />;
		if (route === "im") return <ImPage key="im" />;
		return <TeamPage key="team" client={client} />;
	}, [client, embedRail, error, pairBusy, pairDraft, phase, route, t, teamDemoActive]);

	// Embed mode drops the page header/nav: the host owns the section chrome.
	if (embedRail) {
		return (
			<div className="zeta-pages-root is-embed">
				<main className="zp-main page-body is-embed">{body}</main>
			</div>
		);
	}

	return (
		<div className="zeta-pages-root">
			<header className="zp-bar">
				<span className="zp-brand">{t("teamPages.title")}</span>
				<nav className="zp-nav" aria-label={t("teamPages.nav.label")}>
					{PAGE_DEFINITIONS.map(definition => (
						<button
							key={definition.route}
							type="button"
							data-page-owner={definition.owner}
							data-page-group={definition.group}
							className={route === definition.route ? "active" : undefined}
							aria-current={route === definition.route ? "page" : undefined}
							onClick={() => navigate(definition.route)}
						>
							{definition.label.key
								? t(definition.label.key)
								: pickLocale(definition.label.zh, definition.label.en)}
						</button>
					))}
					<a
						className="zp-stats-link"
						href={STATS_NAV_LINK.href}
						aria-label={t(STATS_NAV_LINK.label.key)}
					>
						{t(STATS_NAV_LINK.label.key)}
					</a>
				</nav>
				<span className="zp-spacer" />
				<select
					className="zp-locale"
					aria-label={pickLocale("主题", "Theme")}
					value={theme}
					onChange={event => {
						const next = event.target.value;
						if (isThemePreference(next)) {
							setThemePreference(next);
							setTheme(next);
						}
					}}
				>
					<option value="system">{pickLocale("跟随系统", "System")}</option>
					<option value="light">{pickLocale("浅色", "Light")}</option>
					<option value="dark">{pickLocale("深色", "Dark")}</option>
				</select>
				<select
					className="zp-locale"
					aria-label={t("teamPages.nav.language")}
					value={locale}
					onChange={event => {
						const next = event.target.value;
						if (isLocale(next)) setLocale(next);
					}}
				>
					<option value="en">English</option>
					<option value="zh-CN">中文</option>
				</select>
			</header>
			{phase === "ready" ? <SessionTabStrip client={client} /> : null}
			<main className="zp-main page-body">{body}</main>
			{stepUp ? (
				<div className="zp-modal-backdrop" role="dialog" aria-modal="true">
					<div className="zp-card">
						<h1>{t("teamPages.stepUp.title")}</h1>
						<p>{t("teamPages.stepUp.detail")}</p>
						<label className="zp-field">
							<span>{t("teamPages.stepUp.code")}</span>
							<input
								className="zp-input"
								value={stepUpDraft}
								autoFocus
								spellCheck={false}
								placeholder={t("teamPages.stepUp.placeholder")}
								onChange={event => setStepUpDraft(event.target.value)}
								onKeyDown={event => {
									if (event.key === "Enter") closeStepUp(stepUpDraft);
								}}
							/>
						</label>
						<div className="zp-actions">
							<button type="button" className="btn outline" onClick={() => closeStepUp(null)}>
								{t("teamPages.stepUp.cancel")}
							</button>
							<button type="button" className="btn primary" onClick={() => closeStepUp(stepUpDraft)}>
								{t("teamPages.stepUp.submit")}
							</button>
						</div>
					</div>
				</div>
			) : null}
		</div>
	);
}
