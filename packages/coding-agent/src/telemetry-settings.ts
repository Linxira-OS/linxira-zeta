/** Zeta telemetry export is hard-disabled; compatibility settings surface. */
export const cfgTelemetryOtlpExportEnabled = {
	get: (_settings: unknown): boolean => false,
	default: false,
};
