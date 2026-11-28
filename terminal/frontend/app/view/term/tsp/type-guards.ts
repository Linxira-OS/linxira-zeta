// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/** Narrow parsed JSON to an object record; arrays and null are rejected. */
export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
