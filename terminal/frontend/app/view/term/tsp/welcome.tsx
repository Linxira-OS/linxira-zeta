// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * The default blank-session backdrop: a small character-art wordmark with a
 * restrained scan/pulse effect. It is decorative only and never takes focus.
 * The fish tank is an explicit easter egg, not the default.
 */
import { memo, type CSSProperties } from "react";
import "./welcome.css";

const GLYPHS = [
	"  ███████╗███████╗████████╗ █████╗ ",
	"  ╚══███╔╝██╔════╝╚══██╔══╝██╔══██╗",
	"    ███╔╝ █████╗     ██║   ███████║",
	"   ███╔╝  ██╔══╝     ██║   ██╔══██║",
	"  ███████╗███████╗   ██║   ██║  ██║",
	"  ╚══════╝╚══════╝   ╚═╝   ╚═╝  ╚═╝",
] as const;

const PULSES = ["▚", "▞", "▙", "▟", "▛", "▜", "◆", "◇", "·"] as const;

export const WelcomeArt = memo(function WelcomeArt({
	dark,
	reduceMotion,
	visible = true,
}: {
	dark: boolean;
	reduceMotion: boolean;
	visible?: boolean;
}) {
	return (
		<div
			className="term-welcome-art"
			data-dark={dark ? "true" : "false"}
			data-motion={reduceMotion ? "reduced" : "full"}
			data-visible={visible ? undefined : "false"}
			aria-hidden="true"
		>
			<div className="term-welcome-glow" />
			<pre className="term-welcome-glyphs">
				{GLYPHS.map((line, row) => (
					<span key={row} className="term-welcome-row" style={{ "--row": row } as CSSProperties}>
						{line}
					</span>
				))}
			</pre>
			<div className="term-welcome-rail">
				{PULSES.map((pulse, index) => (
					<span key={pulse} className="term-welcome-pulse" style={{ "--i": index } as CSSProperties}>
						{pulse}
					</span>
				))}
			</div>
			<div className="term-welcome-caption">ZETA // local agent // terminal surface</div>
		</div>
	);
});
