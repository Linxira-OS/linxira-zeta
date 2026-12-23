// SPDX-License-Identifier: Apache-2.0

// Package gitops runs the terminal's own git queries and mutations. It is
// independent of Zeta agent sessions: the native terminal shell can show the
// working tree, branches, commit graph and diffs for any workspace directory.
package gitops

import (
	"context"
	"fmt"
	"strconv"
	"strings"
)

// Runner executes git with args in dir and returns stdout.
type Runner func(ctx context.Context, dir string, args ...string) (string, error)

// Service wraps a git runner. A nil Service is not usable; use New.
type Service struct {
	run Runner
}

// New returns a service that invokes the local git binary (hidden console on Windows).
func New() *Service {
	return &Service{run: runGit}
}

// NewWithRunner lets tests inject a deterministic runner.
func NewWithRunner(r Runner) *Service {
	return &Service{run: r}
}

func (s *Service) exec(ctx context.Context, dir string, args ...string) (string, error) {
	if s == nil || s.run == nil {
		return "", fmt.Errorf("git runner is unavailable")
	}
	return s.run(ctx, dir, args...)
}

// Change is one working-tree entry from git status.
type Change struct {
	Path           string
	OrigPath       string
	IndexStatus    string
	WorktreeStatus string
	// Status is the one-character badge shown in the sidebar.
	Status    string
	Staged    bool
	Unstaged  bool
	Untracked bool
}

// Status is the repository state shown by the native shell.
type Status struct {
	IsRepo     bool
	Root       string
	Branch     string
	Upstream   string
	Ahead      int
	Behind     int
	Staged     int
	Unstaged   int
	Untracked  int
	Changes    []Change
	LastCommit string
}

// Branch is one local branch row.
type Branch struct {
	Name     string
	Current  bool
	Upstream string
	OID      string
	Subject  string
	Ahead    int
	Behind   int
}

// Commit is one history row for the graph/details pane.
type Commit struct {
	OID     string
	Short   string
	Subject string
	Author  string
	Date    string
	Refs    []string
}

// Status reads git status for dir. A non-repository returns Status{IsRepo:false}, nil.
func (s *Service) Status(ctx context.Context, dir string) (Status, error) {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return Status{}, nil
	}
	root, err := s.exec(ctx, dir, "rev-parse", "--show-toplevel")
	if err != nil {
		return Status{IsRepo: false}, nil
	}
	// rev-parse terminates its output with a newline. Windows CreateProcess
	// rejects a working directory with trailing whitespace (ERROR_DIRECTORY),
	// so every later git call must receive the trimmed root.
	root = strings.TrimSpace(root)
	if root == "" {
		return Status{IsRepo: false}, nil
	}
	st := Status{IsRepo: true, Root: root}
	if branch, err := s.exec(ctx, root, "rev-parse", "--abbrev-ref", "HEAD"); err == nil {
		st.Branch = strings.TrimSpace(branch)
		if st.Branch == "HEAD" {
			st.Branch = ""
		}
	}
	if upstream, err := s.exec(ctx, root, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"); err == nil {
		st.Upstream = strings.TrimSpace(upstream)
		if counts, err := s.exec(ctx, root, "rev-list", "--left-right", "--count", "@{upstream}...HEAD"); err == nil {
			fields := strings.Fields(counts)
			if len(fields) == 2 {
				st.Behind, _ = strconv.Atoi(fields[0])
				st.Ahead, _ = strconv.Atoi(fields[1])
			}
		}
	}
	raw, err := s.exec(ctx, root, "status", "--porcelain=v1", "-z", "--untracked-files=all")
	if err != nil {
		return st, err
	}
	changes := ParsePorcelainStatus(raw)
	st.Changes = changes
	for _, c := range changes {
		if c.Staged {
			st.Staged++
		}
		if c.Unstaged {
			st.Unstaged++
		}
		if c.Untracked {
			st.Untracked++
		}
	}
	if summary, err := s.exec(ctx, root, "log", "-1", "--format=%h %s"); err == nil {
		st.LastCommit = strings.TrimSpace(summary)
	}
	return st, nil
}

// ParsePorcelainStatus parses `git status --porcelain=v1 -z` output.
func ParsePorcelainStatus(raw string) []Change {
	if raw == "" {
		return nil
	}
	parts := strings.Split(raw, "\x00")
	changes := make([]Change, 0, len(parts))
	for i := 0; i < len(parts); i++ {
		entry := parts[i]
		if len(entry) < 4 || entry[2] != ' ' {
			continue
		}
		x, y := entry[0:1], entry[1:2]
		path := entry[3:]
		c := Change{Path: path, IndexStatus: x, WorktreeStatus: y}
		if (x == "R" || x == "C" || y == "R" || y == "C") && i+1 < len(parts) {
			c.OrigPath = parts[i+1]
			i++
		}
		if x == "?" && y == "?" {
			c.Untracked = true
			c.Status = "?"
		} else {
			c.Staged = x != " " && x != "?"
			c.Unstaged = y != " " && y != "?"
			badge := y
			if badge == " " || badge == "" {
				badge = x
			}
			if badge == "?" && c.Unstaged {
				badge = "M"
			}
			c.Status = badge
		}
		changes = append(changes, c)
	}
	return changes
}

// Diff returns a unified diff for the working tree, index, or one commit.
func (s *Service) Diff(ctx context.Context, dir, path string, staged bool, oid string) (string, error) {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return "", nil
	}
	args := []string{"diff", "--no-color"}
	switch {
	case strings.TrimSpace(oid) != "":
		args = []string{"show", "--no-color", "--format=", "--first-parent", strings.TrimSpace(oid), "--"}
	case staged:
		args = []string{"diff", "--cached", "--no-color", "--"}
	default:
		args = []string{"diff", "--no-color", "--"}
	}
	if strings.TrimSpace(path) != "" {
		args = append(args, path)
	}
	return s.exec(ctx, dir, args...)
}

// Stage adds paths to the index.
func (s *Service) Stage(ctx context.Context, dir string, paths ...string) error {
	if len(paths) == 0 {
		paths = []string{"-A"}
	} else {
		paths = append([]string{"--"}, paths...)
	}
	_, err := s.exec(ctx, dir, append([]string{"add"}, paths...)...)
	return err
}

// Unstage removes paths from the index, supporting repositories with no HEAD yet.
func (s *Service) Unstage(ctx context.Context, dir string, paths ...string) error {
	spec := append([]string{"--"}, paths...)
	if len(paths) == 0 {
		spec = []string{"--", "."}
	}
	if _, err := s.exec(ctx, dir, append([]string{"reset", "-q", "HEAD"}, spec...)...); err == nil {
		return nil
	}
	args := append([]string{"rm", "--cached", "-r", "--ignore-unmatch", "-q"}, spec...)
	_, err := s.exec(ctx, dir, args...)
	return err
}

// Commit creates a commit with message.
func (s *Service) Commit(ctx context.Context, dir, message string) (string, error) {
	return s.exec(ctx, dir, "commit", "-m", message)
}

// Branches lists local branches, current first.
func (s *Service) Branches(ctx context.Context, dir string) ([]Branch, error) {
	raw, err := s.exec(ctx, dir, "branch", "--format=%(HEAD)%00%(refname:short)%00%(upstream:short)%00%(objectname:short)%00%(subject)")
	if err != nil {
		return nil, err
	}
	branches := []Branch{}
	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimRight(line, "\r")
		if line == "" {
			continue
		}
		fields := strings.SplitN(line, "\x00", 5)
		if len(fields) < 5 {
			continue
		}
		branches = append(branches, Branch{
			Current:  fields[0] == "*",
			Name:     fields[1],
			Upstream: fields[2],
			OID:      fields[3],
			Subject:  fields[4],
		})
	}
	return branches, nil
}

// Checkout switches to a local branch.
func (s *Service) Checkout(ctx context.Context, dir, branch string) error {
	branch = strings.TrimSpace(branch)
	if branch == "" {
		return fmt.Errorf("branch is empty")
	}
	_, err := s.exec(ctx, dir, "checkout", branch)
	return err
}

// Log returns recent commits.
func (s *Service) Log(ctx context.Context, dir string, limit int) ([]Commit, error) {
	if limit <= 0 {
		limit = 80
	}
	raw, err := s.exec(ctx, dir, "log", "-n", strconv.Itoa(limit), "--format=%H%x00%h%x00%an%x00%aI%x00%s%x00%D%x1e")
	if err != nil {
		return nil, err
	}
	commits := []Commit{}
	for _, record := range strings.Split(raw, "\x1e") {
		record = strings.TrimSpace(record)
		if record == "" {
			continue
		}
		fields := strings.Split(record, "\x00")
		if len(fields) < 6 {
			continue
		}
		c := Commit{OID: fields[0], Short: fields[1], Author: fields[2], Date: fields[3], Subject: fields[4]}
		if refs := strings.TrimSpace(fields[5]); refs != "" {
			for _, ref := range strings.Split(refs, ",") {
				if ref = strings.TrimSpace(ref); ref != "" {
					c.Refs = append(c.Refs, ref)
				}
			}
		}
		commits = append(commits, c)
	}
	return commits, nil
}
