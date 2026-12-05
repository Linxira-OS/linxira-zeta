import { describe, expect, it, vi } from "bun:test";
import type { ImageContent } from "@linxiraos/pi-ai";
import { EnhancedPasteController } from "@linxiraos/zeta/utils/enhanced-paste";

const ST = "\x1b\\";
const BEL = "\x07";
const OSC = "\x1b]5522;";

function packet(metadata: string, payload?: string): string {
	return `${OSC}${metadata}${payload === undefined ? "" : `;${payload}`}${ST}`;
}

function unexpectedNativePaste(): never {
	throw new Error("unexpected native clipboard paste");
}

function unexpectedHtmlPaste(): never {
	throw new Error("unexpected HTML paste");
}

describe("EnhancedPasteController", () => {
	it("hands an image paste over as soon as it is chosen, its bytes once they are in", async () => {
		const writes: string[] = [];
		const images: Promise<ImageContent | null>[] = [];
		const statuses: string[] = [];
		const controller = new EnhancedPasteController({
			write: data => writes.push(data),
			pasteText: () => statuses.push("unexpected text paste"),
			pasteImage: image => {
				images.push(image);
			},
			acceptsHtml: () => false,
			pasteHtml: unexpectedHtmlPaste,
			showStatus: message => statuses.push(message),
			pasteNative: unexpectedNativePaste,
		});

		controller.enable();
		expect(writes).toEqual(["\x1b[?5522h"]);

		const imageMime = Buffer.from("image/png", "utf8").toString("base64");
		const textMime = Buffer.from("text/plain", "utf8").toString("base64");
		const password = Buffer.from("secret123", "utf8").toString("base64");
		controller.handleInput(packet(`type=read:status=OK:pw=${password}`));
		controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
		controller.handleInput(packet(`type=read:status=DATA:mime=${imageMime}`));
		controller.handleInput(packet("type=read:status=DONE"));

		const pasteEventName = Buffer.from("Paste event", "utf8").toString("base64");
		expect(writes.at(-1)).toBe(`${OSC}type=read:pw=${password}:name=${pasteEventName}:mime=${imageMime}${BEL}`);
		// Its chip can show while the data arrives.
		expect(images).toHaveLength(1);

		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${imageMime}`, Buffer.from("image-", "utf8").toString("base64")),
		);
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${imageMime}`, Buffer.from("bytes", "utf8").toString("base64")),
		);
		controller.handleInput(packet("type=read:status=DONE"));

		expect(await images[0]).toEqual({
			type: "image",
			data: Buffer.from("image-bytes", "utf8").toString("base64"),
			mimeType: "image/png",
		});
		expect(statuses).toEqual([]);
	});

	it("settles a handed-over image with none when its read fails", async () => {
		const statuses: string[] = [];
		const images: Promise<ImageContent | null>[] = [];
		const controller = new EnhancedPasteController({
			write: () => {},
			pasteText: () => {},
			pasteImage: image => {
				images.push(image);
			},
			acceptsHtml: () => false,
			pasteHtml: unexpectedHtmlPaste,
			showStatus: message => statuses.push(message),
			pasteNative: unexpectedNativePaste,
		});
		const imageMime = Buffer.from("image/png", "utf8").toString("base64");
		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(packet(`type=read:status=DATA:mime=${imageMime}`));
		controller.handleInput(packet("type=read:status=DONE"));
		expect(images).toHaveLength(1);
		controller.handleInput(packet("type=read:status=EIO"));
		expect(await images[0]).toBeNull();
		expect(statuses).toEqual(["Enhanced paste failed: EIO"]);
	});

	it("settles a handed-over image with none when its read times out", async () => {
		vi.useFakeTimers();
		try {
			const images: Promise<ImageContent | null>[] = [];
			const controller = new EnhancedPasteController(
				{
					write: () => {},
					pasteText: () => {},
					pasteImage: image => {
						images.push(image);
					},
					acceptsHtml: () => false,
					pasteHtml: unexpectedHtmlPaste,
					showStatus: () => {},
					pasteNative: unexpectedNativePaste,
				},
				{ stateTimeoutMs: 5 },
			);
			const imageMime = Buffer.from("image/png", "utf8").toString("base64");
			controller.handleInput(packet("type=read:status=OK"));
			controller.handleInput(packet(`type=read:status=DATA:mime=${imageMime}`));
			controller.handleInput(packet("type=read:status=DONE"));
			expect(images).toHaveLength(1);
			vi.advanceTimersByTime(20);
			expect(await images[0]).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it("falls back to text/plain and carries primary-selection location into the read request", () => {
		const writes: string[] = [];
		const pastedText: string[] = [];
		const controller = new EnhancedPasteController({
			write: data => writes.push(data),
			pasteText: text => pastedText.push(text),
			pasteImage: () => {
				throw new Error("unexpected image paste");
			},
			acceptsHtml: () => false,
			pasteHtml: unexpectedHtmlPaste,
			showStatus: message => pastedText.push(`status:${message}`),
			pasteNative: unexpectedNativePaste,
		});

		const textMime = Buffer.from("text/plain", "utf8").toString("base64");
		const password = Buffer.from("secret456", "utf8").toString("base64");
		const pasteEventName = Buffer.from("Paste event", "utf8").toString("base64");
		expect(controller.handleInput("plain text")).toBe(false);
		controller.handleInput(packet(`type=read:status=OK:loc=primary:pw=${password}`));
		controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
		controller.handleInput(packet("type=read:status=DONE"));

		expect(writes).toEqual([
			`${OSC}type=read:loc=primary:pw=${password}:name=${pasteEventName}:mime=${textMime}${BEL}`,
		]);

		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("hello ", "utf8").toString("base64")),
		);
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("world", "utf8").toString("base64")),
		);
		controller.handleInput(packet("type=read:status=DONE"));

		expect(pastedText).toEqual(["hello world"]);
	});

	it("falls back to the native clipboard reader when the listing has no supported MIME type", () => {
		const writes: string[] = [];
		const statuses: string[] = [];
		let nativeAvailable = true;
		let nativePastes = 0;
		const controller = new EnhancedPasteController({
			write: data => writes.push(data),
			pasteText: () => {},
			pasteImage: () => {},
			acceptsHtml: () => false,
			pasteHtml: unexpectedHtmlPaste,
			showStatus: message => statuses.push(message),
			pasteNative: () => {
				nativePastes++;
				return nativeAvailable;
			},
		});

		// macOS screenshots copied straight to the clipboard list only `image/tiff` (#17696).
		const tiffMime = Buffer.from("image/tiff", "utf8").toString("base64");
		expect(controller.handleInput(packet("type=read:status=OK"))).toBe(true);
		expect(controller.handleInput(packet(`type=read:status=DATA:mime=${tiffMime}`))).toBe(true);
		expect(controller.handleInput(packet("type=read:status=DONE"))).toBe(true);

		expect(nativePastes).toBe(1);
		expect(writes).toEqual([]);
		expect(statuses).toEqual([]);

		// Remote session: the native clipboard is not the user's, so report the unsupported listing.
		nativeAvailable = false;
		const htmlMime = Buffer.from("text/html", "utf8").toString("base64");
		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(packet(`type=read:status=DATA:mime=${htmlMime}`));
		controller.handleInput(packet("type=read:status=DONE"));

		expect(nativePastes).toBe(2);
		expect(writes).toEqual([]);
		expect(statuses).toEqual(["Clipboard paste has no supported text or image data"]);
	});

	it("does not paste the regular clipboard for an unsupported primary-selection listing", () => {
		const statuses: string[] = [];
		const controller = new EnhancedPasteController({
			write: () => {},
			pasteText: () => {},
			pasteImage: () => {},
			acceptsHtml: () => false,
			pasteHtml: unexpectedHtmlPaste,
			showStatus: message => statuses.push(message),
			pasteNative: unexpectedNativePaste,
		});

		const tiffMime = Buffer.from("image/tiff", "utf8").toString("base64");
		controller.handleInput(packet("type=read:status=OK:loc=primary"));
		controller.handleInput(packet(`type=read:status=DATA:mime=${tiffMime}`));
		controller.handleInput(packet("type=read:status=DONE"));

		expect(statuses).toEqual(["Clipboard paste has no supported text or image data"]);
	});

	it("decodes Kitty's dot-listing DATA payload to discover plain-text and request it", () => {
		const writes: string[] = [];
		const pastedText: string[] = [];
		const controller = new EnhancedPasteController({
			write: data => writes.push(data),
			pasteText: text => pastedText.push(text),
			pasteImage: () => {
				throw new Error("unexpected image paste");
			},
			acceptsHtml: () => false,
			pasteHtml: unexpectedHtmlPaste,
			showStatus: message => pastedText.push(`status:${message}`),
			pasteNative: unexpectedNativePaste,
		});

		const dot = Buffer.from(".", "utf8").toString("base64");
		const textMime = Buffer.from("text/plain", "utf8").toString("base64");
		const password = Buffer.from("secret-token-123", "utf8").toString("base64");
		const pasteEventName = Buffer.from("Paste event", "utf8").toString("base64");

		// Kitty bundles the available MIME types into a single DATA packet
		// whose `mime` field is the literal `.` and whose payload carries a
		// whitespace-separated, base64-encoded list (e.g. "text/plain\n").
		controller.handleInput(packet(`type=read:status=OK:pw=${password}`));
		controller.handleInput(
			packet(
				`type=read:status=DATA:mime=${dot}:pw=${password}`,
				Buffer.from("text/plain\n", "utf8").toString("base64"),
			),
		);
		controller.handleInput(packet(`type=read:status=DONE:pw=${password}`));

		expect(writes.at(-1)).toBe(`${OSC}type=read:pw=${password}:name=${pasteEventName};${textMime}${BEL}`);

		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("hello", "utf8").toString("base64")),
		);
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from(" world", "utf8").toString("base64")),
		);
		controller.handleInput(packet("type=read:status=DONE"));

		expect(pastedText).toEqual(["hello world"]);
	});

	it("prefers images when Kitty's dot-listing payload advertises multiple MIME types", () => {
		const writes: string[] = [];
		const controller = new EnhancedPasteController({
			write: data => writes.push(data),
			pasteText: () => {
				throw new Error("unexpected text paste");
			},
			pasteImage: () => {},
			acceptsHtml: () => false,
			pasteHtml: unexpectedHtmlPaste,
			showStatus: () => {},
			pasteNative: unexpectedNativePaste,
		});

		const dot = Buffer.from(".", "utf8").toString("base64");
		const imageMime = Buffer.from("image/png", "utf8").toString("base64");

		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(
			packet(
				`type=read:status=DATA:mime=${dot}`,
				Buffer.from("text/plain image/png text/html\n", "utf8").toString("base64"),
			),
		);
		controller.handleInput(packet("type=read:status=DONE"));

		expect(writes.at(-1)).toBe(`${OSC}type=read;${imageMime}${BEL}`);
	});

	it("reads HTML over plain text only where styled text goes", () => {
		const htmlMime = Buffer.from("text/html", "utf8").toString("base64");
		const textMime = Buffer.from("text/plain", "utf8").toString("base64");
		const listing = Buffer.from("text/plain text/html", "utf8").toString("base64");
		const dot = Buffer.from(".", "utf8").toString("base64");
		for (const composer of [true, false]) {
			const writes: string[] = [];
			const pasted: string[] = [];
			const controller = new EnhancedPasteController({
				write: data => writes.push(data),
				pasteText: text => pasted.push(`text:${text}`),
				pasteImage: () => {
					throw new Error("unexpected image paste");
				},
				acceptsHtml: () => composer,
				pasteHtml: html => {
					pasted.push(`html:${html}`);
				},
				showStatus: message => pasted.push(`status:${message}`),
				pasteNative: unexpectedNativePaste,
			});
			controller.handleInput(packet("type=read:status=OK"));
			controller.handleInput(packet(`type=read:status=DATA:mime=${dot}`, listing));
			controller.handleInput(packet("type=read:status=DONE"));
			const mime = composer ? htmlMime : textMime;
			expect(writes.at(-1)).toBe(`${OSC}type=read;${mime}${BEL}`);

			const body = composer ? "<b>hi</b>" : "hi";
			controller.handleInput(packet("type=read:status=OK"));
			controller.handleInput(
				packet(`type=read:status=DATA:mime=${mime}`, Buffer.from(body, "utf8").toString("base64")),
			);
			controller.handleInput(packet("type=read:status=DONE"));
			expect(pasted).toEqual([composer ? "html:<b>hi</b>" : "text:hi"]);
		}
	});

	it("times out a listing the terminal never finishes, so the next paste still lands", () => {
		vi.useFakeTimers();
		try {
			const pastedText: string[] = [];
			const statuses: string[] = [];
			const controller = new EnhancedPasteController(
				{
					write: () => {},
					pasteText: text => pastedText.push(text),
					pasteImage: () => {
						throw new Error("unexpected image paste");
					},
					acceptsHtml: () => false,
					pasteHtml: unexpectedHtmlPaste,
					showStatus: message => statuses.push(message),
					pasteNative: unexpectedNativePaste,
				},
				{ stateTimeoutMs: 5 },
			);
			const textMime = Buffer.from("text/plain", "utf8").toString("base64");

			// A listing whose DONE never arrives must not leave the controller stuck.
			controller.handleInput(packet("type=read:status=OK"));
			controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
			vi.advanceTimersByTime(20);

			// The next paste is listed and reads normally.
			controller.handleInput(packet("type=read:status=OK"));
			controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
			controller.handleInput(packet("type=read:status=DONE"));
			controller.handleInput(packet("type=read:status=OK"));
			controller.handleInput(
				packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("fresh", "utf8").toString("base64")),
			);
			controller.handleInput(packet("type=read:status=DONE"));
			expect(pastedText).toEqual(["fresh"]);
			expect(statuses).toEqual([]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("times out a stuck read without pasting its partial chunks into a later paste", () => {
		vi.useFakeTimers();
		try {
			const pastedText: string[] = [];
			const statuses: string[] = [];
			const controller = new EnhancedPasteController(
				{
					write: () => {},
					pasteText: text => pastedText.push(text),
					pasteImage: () => {
						throw new Error("unexpected image paste");
					},
					acceptsHtml: () => false,
					pasteHtml: unexpectedHtmlPaste,
					showStatus: message => statuses.push(message),
					pasteNative: unexpectedNativePaste,
				},
				{ stateTimeoutMs: 5 },
			);
			const textMime = Buffer.from("text/plain", "utf8").toString("base64");

			controller.handleInput(packet("type=read:status=OK"));
			controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
			controller.handleInput(packet("type=read:status=DONE"));
			// A read receives one chunk but never its DONE: the next paste must not
			// append to (or be ended by) that abandoned transfer.
			controller.handleInput(
				packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("old", "utf8").toString("base64")),
			);
			vi.advanceTimersByTime(20);

			controller.handleInput(packet("type=read:status=OK"));
			controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
			controller.handleInput(packet("type=read:status=DONE"));
			controller.handleInput(packet("type=read:status=OK"));
			controller.handleInput(
				packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("fresh", "utf8").toString("base64")),
			);
			controller.handleInput(packet("type=read:status=DONE"));
			expect(pastedText).toEqual(["fresh"]);
			expect(statuses).toEqual(["Clipboard paste timed out"]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("keeps a read's own OK as an acknowledgement instead of restarting the listing", () => {
		const writes: string[] = [];
		const pastedText: string[] = [];
		const controller = new EnhancedPasteController({
			write: data => writes.push(data),
			pasteText: text => pastedText.push(text),
			pasteImage: () => {
				throw new Error("unexpected image paste");
			},
			acceptsHtml: () => false,
			pasteHtml: unexpectedHtmlPaste,
			showStatus: () => {},
			pasteNative: unexpectedNativePaste,
		});
		const textMime = Buffer.from("text/plain", "utf8").toString("base64");
		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
		controller.handleInput(packet("type=read:status=DONE"));
		const requests = writes.length;
		// The response to our read request starts with an OK and no password.
		controller.handleInput(packet("type=read:status=OK"));
		expect(writes).toHaveLength(requests);
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("kept", "utf8").toString("base64")),
		);
		controller.handleInput(packet("type=read:status=DONE"));
		expect(pastedText).toEqual(["kept"]);
	});

	it("lets a new paste event supersede a stuck read instead of waiting for its timeout", () => {
		const pastedText: string[] = [];
		const controller = new EnhancedPasteController({
			write: () => {},
			pasteText: text => pastedText.push(text),
			pasteImage: () => {
				throw new Error("unexpected image paste");
			},
			acceptsHtml: () => false,
			pasteHtml: unexpectedHtmlPaste,
			showStatus: () => {},
			pasteNative: unexpectedNativePaste,
		});
		const textMime = Buffer.from("text/plain", "utf8").toString("base64");
		controller.handleInput(packet("type=read:status=OK:pw=b2xk"));
		controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
		controller.handleInput(packet("type=read:status=DONE"));
		// The read starts but never finishes; its partial bytes must not leak.
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("old", "utf8").toString("base64")),
		);
		// A fresh paste event (a different single-use token) arrives mid-read.
		controller.handleInput(packet("type=read:status=OK:pw=bmV3"));
		controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
		controller.handleInput(packet("type=read:status=DONE"));
		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("fresh", "utf8").toString("base64")),
		);
		controller.handleInput(packet("type=read:status=DONE"));
		expect(pastedText).toEqual(["fresh"]);
	});

	it("clears a transfer left pending across a re-enable, so the first paste after it lands", () => {
		const pastedText: string[] = [];
		const controller = new EnhancedPasteController({
			write: () => {},
			pasteText: text => pastedText.push(text),
			pasteImage: () => {
				throw new Error("unexpected image paste");
			},
			acceptsHtml: () => false,
			pasteHtml: unexpectedHtmlPaste,
			showStatus: () => {},
			pasteNative: unexpectedNativePaste,
		});
		const textMime = Buffer.from("text/plain", "utf8").toString("base64");
		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
		controller.handleInput(packet("type=read:status=DONE"));
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("old", "utf8").toString("base64")),
		);
		// Back from a suspend: the terminal was taken again, so the old read is gone.
		controller.enable();
		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
		controller.handleInput(packet("type=read:status=DONE"));
		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("fresh", "utf8").toString("base64")),
		);
		controller.handleInput(packet("type=read:status=DONE"));
		expect(pastedText).toEqual(["fresh"]);
	});

	it("caps a read's bytes, reports it and accepts the next paste", () => {
		const pastedText: string[] = [];
		const statuses: string[] = [];
		const controller = new EnhancedPasteController(
			{
				write: () => {},
				pasteText: text => pastedText.push(text),
				pasteImage: () => {
					throw new Error("unexpected image paste");
				},
				acceptsHtml: () => false,
				pasteHtml: unexpectedHtmlPaste,
				showStatus: message => statuses.push(message),
				pasteNative: unexpectedNativePaste,
			},
			{ maxBytes: 8 },
		);
		const textMime = Buffer.from("text/plain", "utf8").toString("base64");
		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
		controller.handleInput(packet("type=read:status=DONE"));
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("123456789", "utf8").toString("base64")),
		);
		expect(statuses).toEqual(["Clipboard paste was too large"]);

		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(packet(`type=read:status=DATA:mime=${textMime}`));
		controller.handleInput(packet("type=read:status=DONE"));
		controller.handleInput(packet("type=read:status=OK"));
		controller.handleInput(
			packet(`type=read:status=DATA:mime=${textMime}`, Buffer.from("hi", "utf8").toString("base64")),
		);
		controller.handleInput(packet("type=read:status=DONE"));
		expect(pastedText).toEqual(["hi"]);
	});
});
