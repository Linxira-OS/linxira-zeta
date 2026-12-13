import type { AgentSession } from "../../../session/agent-session";
import { getRpcSession } from "../../web-gateway/agents";
import { ensureLiveSession, requiredString, unavailable } from "../gateway.js";
import { pagesPrivateResources } from "../private-resources.js";
import type { PagesHostContext } from "../registry.js";
import { PagesBrowserObservationService } from "./browser-observation.js";
import { PagesManagedBrowserService } from "./managed-browser";
import { releaseComputerPrivateOwner } from "./computer-runtime.js";

interface ViewService {
	session: AgentSession;
	sessionId: string;
	browser: PagesBrowserObservationService;
	managed?: PagesManagedBrowserService;
}
const views = new Map<string, ViewService>();
const sessionOwners = new WeakMap<AgentSession, Set<string>>();
export function releasePagesPrivateOwner(owner: string): void {
	releaseComputerPrivateOwner(owner);
	const current = views.get(owner);
	if (!current) return;
	views.delete(owner);
	sessionOwners.get(current.session)?.delete(owner);
	current.browser.dispose();
	current.managed?.dispose();
}
export async function browserRuntime(
	input: unknown,
	context: PagesHostContext,
): Promise<PagesBrowserObservationService> {
	const sessionId = requiredString(input, "sessionId");
	const owner = context.privateOwner;
	const live = () =>
		!!owner &&
		owner.isLive() &&
		owner.expiresAt > Date.now() &&
		!context.selection?.closed &&
		(context.selection === undefined || context.selection.sessionId === sessionId);
	if (!live() || !owner) throw unavailable("private browser resources require a live authenticated view");
	await ensureLiveSession(sessionId);
	const session = getRpcSession(sessionId)?.getSession();
	if (!session || session.isDisposed || !live())
		throw unavailable("browser session is not resident or the view closed");
	const paths = await pagesPrivateResources();
	if (
		!live() ||
		session.isDisposed ||
		session.sessionId !== sessionId ||
		getRpcSession(sessionId)?.getSession() !== session
	)
		throw unavailable("browser session changed while attaching");
	const previous = views.get(owner.id);
	if (previous?.session === session && previous.sessionId === sessionId) return previous.browser;
	releasePagesPrivateOwner(owner.id);
	const browser = new PagesBrowserObservationService(
		session,
		paths.mediaDirectory,
		paths.socketDirectory,
		() =>
			views.get(owner.id)?.browser === browser &&
			live() &&
			session.sessionId === sessionId &&
			getRpcSession(sessionId)?.getSession() === session,
	);
	views.set(owner.id, { session, sessionId, browser });
	let owners = sessionOwners.get(session);
	if (!owners) {
		owners = new Set();
		sessionOwners.set(session, owners);
		const owned = owners;
		const release = () => {
			for (const id of owned) releasePagesPrivateOwner(id);
		};
		session.addDisposer(release);
		session.registerSessionChangeCallback(release);
	}
	owners.add(owner.id);
	return browser;
}

export async function managedBrowserRuntime(
	input: unknown,
	context: PagesHostContext,
	create = true,
): Promise<PagesManagedBrowserService> {
	const browser = await browserRuntime(input, context);
	const owner = context.privateOwner!;
	const view = views.get(owner.id);
	if (!view || view.browser !== browser || !browser.isViewLive()) throw unavailable("managed browser view closed");
	if (view.managed?.isLive()) return view.managed;
	if (!create) throw unavailable("prepare this view's managed browser before reading its tools");
	view.managed?.dispose();
	view.managed = new PagesManagedBrowserService(view.session, {
		enabled: true,
		directory: browser.directory,
		isLive: () => browser.isViewLive(),
	});
	return view.managed;
}
