// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package web

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHandleWaveFileMalformedOffsetSingleError(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/wave/file?zoneid=00000000-0000-0000-0000-000000000001&name=term&offset=x", nil)
	rr := httptest.NewRecorder()

	handleWaveFile(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", rr.Code, http.StatusBadRequest)
	}
	body := rr.Body.String()
	if !strings.HasPrefix(body, "invalid offset: ") {
		t.Fatalf("body = %q, want invalid offset message", body)
	}
	if strings.Count(body, "\n") != 1 {
		t.Fatalf("body = %q, want exactly one error line", body)
	}
	if got := rr.Header().Get(WaveZoneFileInfoHeaderKey); got != "" {
		t.Fatalf("handler continued after invalid offset: %s = %q", WaveZoneFileInfoHeaderKey, got)
	}
}
