import { afterEach, describe, expect, it, vi } from "bun:test";
import * as os from "node:os";
import { parseArgs } from "@linxiraos/zeta/cli/args";
import { applyStartupCwd } from "@linxiraos/zeta/cli/startup-cwd";
import * as utils from "@linxiraos/pi-utils";

const originalProjectDir = utils.getProjectDir();
const platformDescriptor = Object.getOwnPropertyDescriptor(process, "platform");

afterEach(() => {
	vi.restoreAllMocks();
	if (platformDescriptor) Object.defineProperty(process, "platform", platformDescriptor);
	utils.setProjectDir(originalProjectDir);
});

describe("home launch defaults workspace to Temp", () => {
	it("keeps the OS temp directory on Linux $HOME launches", async () => {
		if (!platformDescriptor) throw new Error("process.platform descriptor is unavailable");
		Object.defineProperty(process, "platform", { ...platformDescriptor, value: "linux" });
		vi.spyOn(os, "homedir").mockReturnValue("/home/me");
		vi.spyOn(os, "tmpdir").mockReturnValue("/tmp");
		vi.spyOn(utils, "getProjectDir").mockReturnValue("/home/me");
		vi.spyOn(utils, "directoryExists").mockImplementation(
			async candidate => candidate === "/tmp" || candidate === "/home/me/tmp",
		);
		const setProjectDir = vi.spyOn(utils, "setProjectDir").mockImplementation(() => {});

		const result = await applyStartupCwd(parseArgs([]));

		expect(setProjectDir).toHaveBeenCalledTimes(1);
		expect(setProjectDir).toHaveBeenCalledWith("/tmp");
		expect(result.autoChdir).toEqual({ from: "/home/me", to: "/tmp" });
	});

	it("prefers the Windows Temp directory over ~/tmp", async () => {
		if (!platformDescriptor) throw new Error("process.platform descriptor is unavailable");
		const home = String.raw`C:\Users\me`;
		const temp = String.raw`C:\Users\me\AppData\Local\Temp`;
		Object.defineProperty(process, "platform", { ...platformDescriptor, value: "win32" });
		vi.spyOn(os, "homedir").mockReturnValue(home);
		vi.spyOn(os, "tmpdir").mockReturnValue(temp);
		vi.spyOn(utils, "getProjectDir").mockReturnValue(home);
		vi.spyOn(utils, "directoryExists").mockResolvedValue(true);
		const setProjectDir = vi.spyOn(utils, "setProjectDir").mockImplementation(() => {});

		await applyStartupCwd(parseArgs([]));

		expect(setProjectDir).toHaveBeenCalledTimes(1);
		expect(setProjectDir).toHaveBeenCalledWith(temp);
	});
});
