// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package jobservice exposes the terminal's durable job list as a read-only
// projection for clients that render a terminal session selector. It covers
// the jobs the local job controller manages and the blocks they attach to;
// it never reads or writes agent conversation storage.
package jobservice

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/jobcontroller"
	"github.com/wavetermdev/waveterm/pkg/tsgen/tsgenmeta"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

type JobService struct{}

var JobServiceInstance = &JobService{}

func (*JobService) ListTerminalSessions_Meta() tsgenmeta.MethodMeta {
	return tsgenmeta.MethodMeta{
		Desc:     "list this terminal's durable shell/task sessions (read-only; no agent state)",
		ArgNames: []string{},
	}
}

// ListTerminalSessions lists every durable shell/task job the terminal's job
// controller manages, newest first. Each entry names the connection, command,
// working directory and attached block so a client can render and act on the
// terminal's own sessions.
func (svc *JobService) ListTerminalSessions(ctx context.Context) ([]*wshrpc.TerminalSession, error) {
	jobs, err := wstore.DBGetAllObjsByType[*waveobj.Job](ctx, waveobj.OType_Job)
	if err != nil {
		return nil, fmt.Errorf("failed to list terminal jobs: %w", err)
	}
	attached := make(map[string]*waveobj.Block)
	for _, job := range jobs {
		blockID := strings.TrimSpace(job.AttachedBlockId)
		if blockID == "" {
			continue
		}
		if _, seen := attached[blockID]; seen {
			continue
		}
		block, err := wstore.DBGet[*waveobj.Block](ctx, blockID)
		if err != nil || block == nil {
			continue
		}
		attached[blockID] = block
	}
	sessions := BuildTerminalSessions(jobs, attached, jobcontroller.GetJobConnStatus)
	return sessions, nil
}

// BuildTerminalSessions maps jobs to the wire projection. It is pure so the
// mapping rules (ordering, cwd source, connected flag) are testable without a
// store or a live job controller.
func BuildTerminalSessions(
	jobs []*waveobj.Job,
	blocks map[string]*waveobj.Block,
	connStatus func(jobId string) string,
) []*wshrpc.TerminalSession {
	sessions := make([]*wshrpc.TerminalSession, 0, len(jobs))
	for _, job := range jobs {
		if job == nil || strings.TrimSpace(job.OID) == "" {
			continue
		}
		session := &wshrpc.TerminalSession{
			JobId:           job.OID,
			Kind:            job.JobKind,
			Connection:      job.Connection,
			Cmd:             job.Cmd,
			CmdArgs:         append([]string(nil), job.CmdArgs...),
			AttachedBlockId: job.AttachedBlockId,
			ManagerStatus:   job.JobManagerStatus,
			DoneReason:      job.JobManagerDoneReason,
			StartupError:    job.JobManagerStartupError,
			StartTs:         jobStartTs(job),
			ExitTs:          job.CmdExitTs,
		}
		if connStatus != nil {
			session.Connected = connStatus(job.OID) == jobcontroller.JobConnStatus_Connected
		}
		if block := blocks[job.AttachedBlockId]; block != nil {
			session.Cwd = block.Meta.GetString(waveobj.MetaKey_CmdCwd, "")
		}
		sessions = append(sessions, session)
	}
	sortTerminalSessions(sessions)
	return sessions
}

// jobStartTs is the terminal-facing start time: when the job manager started,
// falling back to the command process start for jobs still initializing.
func jobStartTs(job *waveobj.Job) int64 {
	if job.JobManagerStartTs > 0 {
		return job.JobManagerStartTs
	}
	return job.CmdStartTs
}

// sortTerminalSessions orders rows newest first, with the job id as a stable
// tie-break so repeated loads keep the same order.
func sortTerminalSessions(sessions []*wshrpc.TerminalSession) {
	sort.SliceStable(sessions, func(i, j int) bool {
		a, b := sessions[i], sessions[j]
		if a.StartTs != b.StartTs {
			return a.StartTs > b.StartTs
		}
		return a.JobId > b.JobId
	})
}
