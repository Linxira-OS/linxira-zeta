// SPDX-License-Identifier: Apache-2.0

package gitops

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestParsePorcelainStatusHandlesStagedUnstagedUntrackedAndRename(t *testing.T) {
	raw := strings.Join([]string{
		"M  staged.go",
		" M work.go",
		"?? new.txt",
		"R  new_name.go",
		"old_name.go",
		"AM both.go",
		"",
	}, "\x00")
	changes := ParsePorcelainStatus(raw)
	if len(changes) != 5 {
		t.Fatalf("changes = %d, want 5: %#v", len(changes), changes)
	}
	if !changes[0].Staged || changes[0].Unstaged || changes[0].Status != "M" {
		t.Fatalf("staged change = %#v", changes[0])
	}
	if changes[1].Staged || !changes[1].Unstaged || changes[1].Status != "M" {
		t.Fatalf("worktree change = %#v", changes[1])
	}
	if !changes[2].Untracked || changes[2].Status != "?" {
		t.Fatalf("untracked change = %#v", changes[2])
	}
	if !changes[3].Staged || changes[3].OrigPath != "old_name.go" || changes[3].Path != "new_name.go" {
		t.Fatalf("renamed change = %#v", changes[3])
	}
	if !changes[4].Staged || !changes[4].Unstaged || changes[4].Status != "M" {
		t.Fatalf("both-side change = %#v", changes[4])
	}
}

func TestStatusQueriesRepositoryAndCounts(t *testing.T) {
	var calls []string
	svc := NewWithRunner(func(_ context.Context, dir string, args ...string) (string, error) {
		calls = append(calls, strings.Join(args, " "))
		joined := strings.Join(args, " ")
		switch {
		case joined == "rev-parse --show-toplevel":
			return "/repo\n", nil
		case joined == "rev-parse --abbrev-ref HEAD":
			return "main\n", nil
		case strings.HasPrefix(joined, "rev-parse --abbrev-ref --symbolic-full-name"):
			return "origin/main\n", nil
		case strings.HasPrefix(joined, "rev-list --left-right --count"):
			return "2\t1\n", nil
		case strings.HasPrefix(joined, "status --porcelain=v1"):
			return "M  a.go\x00 M b.go\x00?? c.go\x00", nil
		case strings.HasPrefix(joined, "log -1"):
			return "abc123 Merge\n", nil
		}
		return "", errors.New("unexpected " + joined)
	})
	st, err := svc.Status(context.Background(), "/workspace")
	if err != nil {
		t.Fatal(err)
	}
	if !st.IsRepo || st.Root != "/repo" || st.Branch != "main" || st.Upstream != "origin/main" {
		t.Fatalf("status = %#v", st)
	}
	if st.Ahead != 1 || st.Behind != 2 || st.Staged != 1 || st.Unstaged != 1 || st.Untracked != 1 {
		t.Fatalf("counts = %#v", st)
	}
	if st.LastCommit != "abc123 Merge" || len(st.Changes) != 3 {
		t.Fatalf("status meta = %#v", st)
	}
	if len(calls) == 0 {
		t.Fatal("no git calls recorded")
	}
}

func TestDiffAndMutationsUseExpectedArgs(t *testing.T) {
	var last []string
	svc := NewWithRunner(func(_ context.Context, dir string, args ...string) (string, error) {
		last = append([]string(nil), args...)
		if len(args) > 0 && args[0] == "reset" {
			return "", errors.New("no HEAD")
		}
		return "diff", nil
	})
	ctx := context.Background()
	if out, err := svc.Diff(ctx, "/repo", "a.go", false, ""); err != nil || out != "diff" {
		t.Fatalf("Diff = %q, %v", out, err)
	}
	want := "diff --no-color -- a.go"
	if got := strings.Join(last, " "); got != want {
		t.Fatalf("diff args = %q, want %q", got, want)
	}
	if _, err := svc.Diff(ctx, "/repo", "a.go", false, "abc"); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(last, " "); got != "show --no-color --format= --first-parent abc -- a.go" {
		t.Fatalf("commit diff args = %q", got)
	}
	if err := svc.Stage(ctx, "/repo", "a.go", "b.go"); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(last, " "); got != "add -- a.go b.go" {
		t.Fatalf("stage args = %q", got)
	}
	if err := svc.Unstage(ctx, "/repo", "a.go"); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(last, " "); got != "rm --cached -r --ignore-unmatch -q -- a.go" {
		t.Fatalf("unstage fallback args = %q", got)
	}
	if _, err := svc.Commit(ctx, "/repo", "msg"); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(last, " "); got != "commit -m msg" {
		t.Fatalf("commit args = %q", got)
	}
}

func TestBranchesAndLogParsing(t *testing.T) {
	svc := NewWithRunner(func(_ context.Context, _ string, args ...string) (string, error) {
		switch args[0] {
		case "branch":
			return "*\x00main\x00origin/main\x00abc\x00Initial\n \x00feature\x00\x00def\x00Work\n", nil
		case "log":
			return "oid1\x00oid1\x00Ada\x002026-01-01\x00First\x00HEAD -> main, tag: v1\x1eoid2\x00oid2\x00Bob\x002026-01-02\x00Second\x00\x1e", nil
		}
		return "", nil
	})
	branches, err := svc.Branches(context.Background(), "/repo")
	if err != nil || len(branches) != 2 || !branches[0].Current || branches[0].Name != "main" || branches[1].Upstream != "" {
		t.Fatalf("branches = %#v, err = %v", branches, err)
	}
	commits, err := svc.Log(context.Background(), "/repo", 10)
	if err != nil || len(commits) != 2 || commits[0].Subject != "First" || len(commits[0].Refs) != 2 {
		t.Fatalf("commits = %#v, err = %v", commits, err)
	}
	if commits[1].Refs != nil {
		t.Fatalf("empty refs = %#v", commits[1].Refs)
	}
}
