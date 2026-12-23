/** @jsxImportSource @linxiraos/pi-tui */
/**
 * A cancellable wait (sharing a session, signing in): a spinner beside the
 * message and an `esc cancel` hint. Escape (or the native `cancel` action)
 * calls `onAbort`.
 */
import type { JSXNode, Reactive } from "@linxiraos/pi-tui";
import "../../styles/panels/bordered-loader";
import { Hints } from "./common";
import { matchesSelectCancel } from "../../../config/keybindings/matchers";
import { cancelKbd } from "../../keys/hints";

export interface BorderedLoaderProps {
	readonly message: Reactive<string>;
	/** Cancel the wait (escape). */
	readonly onAbort?: () => void;
}

export function BorderedLoader(props: BorderedLoaderProps): JSXNode {
	const message = () => (typeof props.message === "function" ? props.message() : props.message);
	return (
		<card
			role="zeta.hook.loader"
			onKey={key => {
				if (!matchesSelectCancel(key) || !props.onAbort) return false;
				props.onAbort();
				return true;
			}}
			onAction={act => {
				if (act === "cancel") props.onAbort?.();
			}}
		>
			<row role="zeta.loader" justify="between">
				<row align="baseline" gap="sm">
					<spinner style="braille" />
					<text key="message" spans={() => [{ s: "muted", t: message() }]} />
				</row>
			</row>
			<Hints hints={[{ keys: cancelKbd(), label: "cancel", act: "cancel" }]} />
		</card>
	);
}
