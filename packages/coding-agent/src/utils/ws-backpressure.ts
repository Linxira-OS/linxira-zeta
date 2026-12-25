/**
 * Shared high-water mark for server-owned WebSocket sinks.
 *
 * A client that stops reading must not turn into an unbounded process buffer.
 * Both the Pages event fan-out and the RPC sink check this mark before writing:
 * at or above it the connection is closed, while the session and every other
 * client stay alive. Collab uses the same constant for its relay socket.
 */
export const WS_BACKPRESSURE_THRESHOLD = 64 * 1024;

/** The slice of a socket needed to decide backpressure; Bun exposes the rest. */
export interface BufferedSocket {
	readonly bufferedAmount?: number;
}

/** True when the socket has queued at least the high-water mark. */
export function isSocketBackpressured(socket: BufferedSocket): boolean {
	return (socket.bufferedAmount ?? 0) >= WS_BACKPRESSURE_THRESHOLD;
}

/**
 * Send one frame unless the socket is already backpressured. A thrown send is
 * also `closed`: the caller owns closing/removing the connection.
 */
export function sendBounded(socket: BufferedSocket & { send(data: string): unknown }, data: string): "sent" | "closed" {
	if (isSocketBackpressured(socket)) return "closed";
	try {
		socket.send(data);
		return "sent";
	} catch {
		return "closed";
	}
}
