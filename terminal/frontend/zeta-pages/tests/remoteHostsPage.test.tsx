/**
 * Remote hosts page: read-only inventory markup.
 *
 * The page is what a paired phone sees. It must show the host facts the serve
 * host chose to disclose (name, address, account, ports, cwd) and never render
 * an identity key path or any credential — the read model has no such field,
 * and the presentational list must not invent one.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import { setLocale } from "../../i18n";
import type { RemoteHostRecord } from "../contract/read-models";
import { RemoteHostList } from "../RemoteHostsPage";

afterEach(() => setLocale("en"));

function host(overrides: Partial<RemoteHostRecord> = {}): RemoteHostRecord {
	return {
		name: "prod",
		host: "prod.example",
		username: "lin",
		port: 2222,
		remotePort: 43143,
		cwd: "/srv/app",
		description: "production box",
		scope: "user",
		...overrides,
	};
}

describe("RemoteHostList", () => {
	test("renders the host facts a phone may see", () => {
		const markup = renderToStaticMarkup(<RemoteHostList hosts={[host()]} />);
		expect(markup).toContain("prod");
		expect(markup).toContain("lin@prod.example:2222");
		expect(markup).toContain("127.0.0.1:43143");
		expect(markup).toContain("/srv/app");
		expect(markup).toContain("production box");
		expect(markup).toContain(">user<");
	});

	test("marks project-scope hosts and falls back for absent optional facts", () => {
		const markup = renderToStaticMarkup(
			<RemoteHostList
				hosts={[
					host({
						name: "lab",
						host: "lab.example",
						scope: "project",
						username: undefined,
						port: undefined,
						cwd: undefined,
						description: undefined,
					}),
				]}
			/>,
		);
		expect(markup).toContain("lab");
		expect(markup).toContain(">project<");
		expect(markup).toContain("lab.example");
		expect(markup).toContain("Default (home)");
		expect(markup).not.toContain("keyPath");
	});

	test("renders an empty inventory without placeholder rows", () => {
		const markup = renderToStaticMarkup(<RemoteHostList hosts={[]} />);
		expect(markup).toContain("No Remote SSH hosts are registered.");
		expect(markup).not.toContain("<li");
	});

	test("localizes the scope chips", () => {
		setLocale("zh-CN");
		const markup = renderToStaticMarkup(<RemoteHostList hosts={[host({ scope: "project" })]} />);
		expect(markup).toContain(">项目<");
		expect(markup).toContain("主机上的 SSH 密钥或 ssh-agent（不会显示）");
	});
});
