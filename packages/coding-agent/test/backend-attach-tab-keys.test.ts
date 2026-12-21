/**
 * BackendAttachLink installs its tab shortcuts on construction. `interceptInput`
 * is a prototype method on InteractiveMode and reads `this.shell`, so the link
 * must invoke it with the mode as receiver or connected startup dies before
 * attach with `undefined is not an object (evaluating 'this.shell')`.
 */
import { describe, expect, test } from "bun:test";
import type { InputInterceptor } from "../src/ui/shell";
import { BackendAttachLink } from "../src/backend/attach-link";
import type { ResolvedBackendTarget } from "../src/backend/attach-intent";
import type { InteractiveModeContext } from "../src/modes/types";

describe("BackendAttachLink tab keys", () => {
	test("registers interceptInput with the interactive mode as receiver", () => {
		let registered: InputInterceptor | undefined;
		const shell = {
			interceptInput(handler: InputInterceptor): () => void {
				registered = handler;
				return () => {};
			},
		};
		class Context {
			shell = shell;
			sessionManager = {
				getCwd: () => process.cwd(),
				getSessionFile: () => undefined,
				getSessionName: () => undefined,
			};
			interceptInput(handler: InputInterceptor): () => void {
				return this.shell.interceptInput(handler);
			}
			showSessionSelector(): void {}
			showWarning(): void {}
			showError(): void {}
		}
		const ctx = new Context();
		const target = {
			newSession: true,
			explicit: true,
			backend: {
				baseUrl: "http://127.0.0.1:1",
				identity: { pid: 1, version: "0.0.0", gatewayUrl: "http://127.0.0.1:1" },
			},
		} as unknown as ResolvedBackendTarget;

		expect(() => new BackendAttachLink(ctx as unknown as InteractiveModeContext, target)).not.toThrow();
		expect(registered).toBeInstanceOf(Function);
		expect(registered?.({ type: "key", key: { kind: "press", id: "x" } } as never)).toBe(false);
	});
});
