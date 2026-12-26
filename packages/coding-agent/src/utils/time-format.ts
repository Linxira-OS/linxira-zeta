/**
 * Fixed timestamp formats shared by transcript footers.
 *
 * OMP's turn footer shows the turn's end in the reader's local time, 24-hour,
 * zero-padded to the second. Locale and 12-hour preferences deliberately do not
 * apply: the field is a stable machine-readable fact, not prose.
 */

/** `YYYY-MM-DD HH:mm:ss` in local time (zero-padded, 24-hour). */
export function formatTurnTimestamp(epochMs: number): string {
	if (!Number.isFinite(epochMs)) return "";
	const date = new Date(epochMs);
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	const hours = String(date.getHours()).padStart(2, "0");
	const minutes = String(date.getMinutes()).padStart(2, "0");
	const seconds = String(date.getSeconds()).padStart(2, "0");
	return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}
