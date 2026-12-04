/**
 * IM page: the active IM selector and chat transcript.
 *
 * The backend selector is the single source for the stable conversation
 * number, label and latest completed-task summary; this page loads its rows
 * and then delegates every chat fact to {@link TeamImChatPane}.
 */
import { useEffect, useState } from "react";
import { hostErrorMessage } from "./hostError";
import { useI18n } from "./i18n";
import { TeamImChatPane } from "./TeamImChatPane";
import { loadImChatCandidates, type ImChatCandidate } from "./teamImChatGateway";

export function ImPage() {
	const { t } = useI18n();
	const [candidates, setCandidates] = useState<ImChatCandidate[] | undefined>();
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");

	useEffect(() => {
		let active = true;
		void loadImChatCandidates()
			.then(rows => {
				if (active) setCandidates(rows);
			})
			.catch(cause => {
				if (active) setError(hostErrorMessage(cause, t("teamWorkspace.im.selectorDisconnected")));
			})
			.finally(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
		};
	}, [t]);

	return (
		<section className="page-wide">
			{error ? <div className="banner amber">{error}</div> : null}
			<TeamImChatPane candidates={candidates} loading={loading} />
		</section>
	);
}
