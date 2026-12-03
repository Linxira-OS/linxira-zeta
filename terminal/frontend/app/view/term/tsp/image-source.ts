// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import type { TspBlobData } from "./render-types";

const sources = new WeakMap<TspBlobData, { url: string; refs: number }>();

/** Share the encoded image between previews and the annotator until the last one unmounts. */
export function useImageSource(blob: TspBlobData | undefined): string | undefined {
	const [source, setSource] = useState<{ blob: TspBlobData; url: string }>();
	useEffect(() => {
		if (!blob) {
			setSource(undefined);
			return;
		}
		let entry = sources.get(blob);
		if (!entry) {
			entry = { url: URL.createObjectURL(new Blob([blob.bytes], { type: blob.mime })), refs: 0 };
			sources.set(blob, entry);
		}
		entry.refs++;
		setSource({ blob, url: entry.url });
		return () => {
			if (--entry.refs === 0) {
				URL.revokeObjectURL(entry.url);
				sources.delete(blob);
			}
		};
	}, [blob]);
	return source?.blob === blob ? source?.url : undefined;
}
