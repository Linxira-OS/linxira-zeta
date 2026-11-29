import { EventEmitter } from "node:events";
import { describe, expect, it } from "bun:test";
import { connect, ui } from "@stencil-hq/tern";
import { TspHost } from "../../../../terminal/frontend/app/view/term/tsp/host";

class Input extends EventEmitter {
	readonly isTTY = true;
	isRaw = false;
	setRawMode(mode: boolean): void {
		this.isRaw = mode;
	}
	resume(): void {}
	pause(): void {}
	type(data: string): void {
		this.emit("data", Buffer.from(data));
	}
}

describe("upstream Tern SDK interop", () => {
	it("completes the Tern SDK handshake and renders a surface through our host", async () => {
		const input = new Input();
		// oxlint-disable-next-line prefer-const -- the output closure needs the host before construction
		let host!: TspHost;
		const output = {
			isTTY: true,
			columns: 100,
			write(data: string | Uint8Array): boolean {
				host.accept(typeof data === "string" ? data : new TextDecoder().decode(data));
				return true;
			},
		};
		host = new TspHost({ send: data => input.type(data), cols: 100, features: ["flow"] });
		const session = await connect({ input, output, env: {}, timeout: 500, exitHooks: false });
		expect(session).not.toBeNull();
		const surface = session!.open({ id: "sdk", mode: "inline", title: "SDK" });
		surface.render({ main: ui.text("hello from tern-sdk") });
		surface.stylesheet("sdk-theme", ".sdk{color:red}");
		const flow = session!.open({ id: "sdk-flow", mode: "flow", listen: false });
		flow.render({ main: ui.text("flow") });
		await Bun.sleep(20);
		const snapshot = host.getSnapshot();
		expect(snapshot.helloSeen).toBe(true);
		expect(snapshot.surfaces).toHaveLength(2);
		expect(snapshot.surfaces[0]?.id).toBe("sdk");
		expect(snapshot.surfaces[0]?.styles?.get("sdk-theme")).toBe(".sdk{color:red}");
		expect(snapshot.surfaces[1]?.mode).toBe("flow");
		expect(snapshot.surfaces[1]?.listen).toBe(false);
		await session!.close();
		host.dispose();
	});
});
