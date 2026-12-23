// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jobservice

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/jobcontroller"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// initTestStore points wstore at a fresh sqlite DB so ListTerminalSessions
// runs its real queries. Mirrors wcore.initTestWStore for the same reason:
// wavebase's cached db dir would otherwise reuse the first temp dir.
func initTestStore(t *testing.T) context.Context {
	t.Helper()
	dataDir := t.TempDir()
	previousDataDir := wavebase.DataHome_VarCache
	t.Cleanup(func() { wavebase.DataHome_VarCache = previousDataDir })
	wavebase.DataHome_VarCache = dataDir
	if err := os.MkdirAll(filepath.Join(dataDir, wavebase.WaveDBDir), 0700); err != nil {
		t.Fatalf("failed to create wave db dir: %v", err)
	}
	if err := wstore.InitWStore(); err != nil {
		t.Fatalf("failed to init wstore: %v", err)
	}
	t.Cleanup(func() {
		if err := wstore.CloseWStore(); err != nil {
			t.Error(err)
		}
	})
	return context.Background()
}

func TestBuildTerminalSessionsMapsJobsAndSortsNewestFirst(t *testing.T) {
	attached := &waveobj.Block{
		OID:  "block-2",
		Meta: waveobj.MetaMapType{waveobj.MetaKey_CmdCwd: "/srv/app"},
	}
	jobs := []*waveobj.Job{
		{
			OID: "job-old", Connection: "ssh://box", JobKind: jobcontroller.JobKind_Shell,
			Cmd: "/bin/zsh", CmdArgs: []string{"-l"},
			AttachedBlockId: "block-2", JobManagerStatus: jobcontroller.JobManagerStatus_Running,
			JobManagerStartTs: 1000,
		},
		{
			OID: "job-new", Connection: "ssh://box", JobKind: jobcontroller.JobKind_Task,
			Cmd: "/usr/bin/make", JobManagerStatus: jobcontroller.JobManagerStatus_Done,
			JobManagerDoneReason: "terminated", JobManagerStartTs: 2000,
		},
		nil,
		{OID: ""},
	}
	got := BuildTerminalSessions(jobs, map[string]*waveobj.Block{"block-2": attached}, func(jobID string) string {
		if jobID == "job-new" {
			return jobcontroller.JobConnStatus_Connected
		}
		return jobcontroller.JobConnStatus_Disconnected
	})
	if len(got) != 2 {
		t.Fatalf("sessions = %d, want 2 (malformed jobs skipped)", len(got))
	}
	if got[0].JobId != "job-new" || got[1].JobId != "job-old" {
		t.Fatalf("sessions not newest first: %s, %s", got[0].JobId, got[1].JobId)
	}
	newest := got[0]
	if newest.Kind != jobcontroller.JobKind_Task || newest.ManagerStatus != "done" ||
		newest.DoneReason != "terminated" || !newest.Connected || newest.StartTs != 2000 {
		t.Fatalf("task session = %+v", newest)
	}
	oldest := got[1]
	if oldest.Cmd != "/bin/zsh" || len(oldest.CmdArgs) != 1 || oldest.CmdArgs[0] != "-l" {
		t.Fatalf("shell session command = %+v", oldest)
	}
	if oldest.Cwd != "/srv/app" || oldest.AttachedBlockId != "block-2" || oldest.Connected {
		t.Fatalf("attached shell session = %+v", oldest)
	}
}

func TestBuildTerminalSessionsTieBreakIsStable(t *testing.T) {
	jobs := []*waveobj.Job{
		{OID: "job-b", JobManagerStartTs: 500},
		{OID: "job-a", JobManagerStartTs: 500},
		{OID: "job-c", CmdStartTs: 900},
	}
	first := BuildTerminalSessions(jobs, nil, nil)
	second := BuildTerminalSessions(jobs, nil, nil)
	if len(first) != 3 {
		t.Fatalf("sessions = %d", len(first))
	}
	if first[0].JobId != "job-c" {
		t.Fatalf("CmdStartTs fallback did not order first: %+v", first[0])
	}
	if first[1].JobId != "job-b" || first[2].JobId != "job-a" {
		t.Fatalf("tie-break order = %s, %s", first[1].JobId, first[2].JobId)
	}
	for i := range first {
		if first[i].JobId != second[i].JobId {
			t.Fatalf("order not stable: %v vs %v", first, second)
		}
	}
}

func TestListTerminalSessionsReadsStoreAndSkipsMissingBlocks(t *testing.T) {
	ctx := initTestStore(t)
	block := &waveobj.Block{
		OID: "block-7",
		Meta: waveobj.MetaMapType{
			waveobj.MetaKey_View:       "term",
			waveobj.MetaKey_Controller: "shell",
			waveobj.MetaKey_CmdCwd:     "/home/user/project",
		},
	}
	if err := wstore.DBInsert(ctx, block); err != nil {
		t.Fatalf("insert block: %v", err)
	}
	if err := wstore.DBInsert(ctx, &waveobj.Job{
		OID: "job-attached", Connection: "ssh://box", JobKind: jobcontroller.JobKind_Shell,
		Cmd: "/bin/bash", AttachedBlockId: "block-7",
		JobManagerStatus: jobcontroller.JobManagerStatus_Running, JobManagerStartTs: 42,
	}); err != nil {
		t.Fatalf("insert attached job: %v", err)
	}
	if err := wstore.DBInsert(ctx, &waveobj.Job{
		OID: "job-orphan", Connection: "ssh://box", JobKind: jobcontroller.JobKind_Shell,
		Cmd: "/bin/bash", AttachedBlockId: "block-missing",
		JobManagerStatus: jobcontroller.JobManagerStatus_Done, JobManagerStartTs: 41,
	}); err != nil {
		t.Fatalf("insert orphan job: %v", err)
	}

	sessions, err := JobServiceInstance.ListTerminalSessions(ctx)
	if err != nil {
		t.Fatalf("ListTerminalSessions: %v", err)
	}
	if len(sessions) != 2 {
		t.Fatalf("sessions = %d, want 2", len(sessions))
	}
	if sessions[0].JobId != "job-attached" || sessions[0].Cwd != "/home/user/project" {
		t.Fatalf("attached session = %+v", sessions[0])
	}
	if sessions[1].JobId != "job-orphan" || sessions[1].Cwd != "" {
		t.Fatalf("orphan session = %+v", sessions[1])
	}

	// Deleting the job drops its row on the next read (no stale entry).
	if err := wstore.DBDelete(ctx, waveobj.OType_Job, "job-attached"); err != nil {
		t.Fatalf("delete job: %v", err)
	}
	sessions, err = JobServiceInstance.ListTerminalSessions(ctx)
	if err != nil {
		t.Fatalf("ListTerminalSessions after delete: %v", err)
	}
	if len(sessions) != 1 || sessions[0].JobId != "job-orphan" {
		t.Fatalf("sessions after delete = %+v", sessions)
	}
}

func TestListTerminalSessionsEmptyStore(t *testing.T) {
	ctx := initTestStore(t)
	sessions, err := JobServiceInstance.ListTerminalSessions(ctx)
	if err != nil {
		t.Fatalf("ListTerminalSessions: %v", err)
	}
	if len(sessions) != 0 {
		t.Fatalf("sessions = %+v, want none", sessions)
	}
}

// The projection must not carry agent/conversation identity: its JSON has only
// terminal job keys, and the mapper reads only jobs and attached blocks.
func TestTerminalSessionProjectionHasNoAgentFields(t *testing.T) {
	sessions := BuildTerminalSessions([]*waveobj.Job{{
		OID: "job-1", Connection: "ssh://box", Cmd: "/bin/bash",
		JobManagerStatus: jobcontroller.JobManagerStatus_Running,
	}}, nil, nil)
	if len(sessions) != 1 {
		t.Fatalf("sessions = %d", len(sessions))
	}
	raw, err := json.Marshal(sessions[0])
	if err != nil {
		t.Fatalf("marshal session: %v", err)
	}
	var fields map[string]any
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatalf("unmarshal session: %v", err)
	}
	allowed := map[string]bool{
		"jobid": true, "kind": true, "connection": true, "cmd": true, "cmdargs": true,
		"cwd": true, "attachedblockid": true, "managerstatus": true, "donereason": true,
		"startuperror": true, "connected": true, "startts": true, "exitts": true,
	}
	for key := range fields {
		if !allowed[key] {
			t.Errorf("terminal session JSON leaked non-terminal field %q: %s", key, raw)
		}
	}
	for _, forbidden := range []string{"title", "agent", "sessionid", "conversation", "resume"} {
		if _, ok := fields[forbidden]; ok {
			t.Errorf("terminal session JSON has forbidden field %q: %s", forbidden, raw)
		}
	}
}
