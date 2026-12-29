package agent

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestReadTailDrainsLargeOutputAndKeepsTheEnd(t *testing.T) {
	input := strings.Repeat("a", 2*1024*1024) + "\nfinal error\n"
	tail := readTail(strings.NewReader(input), 1024)
	if len(tail) > 1024 {
		t.Fatalf("tail exceeds limit: %d", len(tail))
	}
	if got := lastNonEmptyLine(tail); got != "final error" {
		t.Fatalf("unexpected final line: %q", got)
	}
}

func TestAdaptersUseTheSharedCLI(t *testing.T) {
	request := RunRequest{
		BinaryPath: "/usr/local/bin/agent",
		WorkDir:    "/tmp/catendar-run",
		CLICommand: "./catendar-cli",
		Prompt:     "plan",
	}
	for _, provider := range []Provider{ProviderCodex, ProviderClaude} {
		adapter, err := ForProvider(provider)
		if err != nil {
			t.Fatalf("resolve %s adapter: %v", provider, err)
		}
		invocation := adapter.Build(request)
		if invocation.Path != request.BinaryPath || invocation.Stdin != request.Prompt {
			t.Fatalf("unexpected %s invocation: %#v", provider, invocation)
		}
		if provider == ProviderClaude && !strings.Contains(strings.Join(invocation.Args, " "), request.CLICommand+" cli") {
			t.Fatalf("Claude invocation does not constrain Bash to the shared CLI: %#v", invocation.Args)
		}
	}
}

func TestPromptRequiresHighRecallAndReceiptAnchoredDeadlines(t *testing.T) {
	prompt := Prompt("./catendar-cli", time.Date(2026, time.September, 5, 12, 0, 0, 0, time.FixedZone("CST", 8*60*60)))

	for _, required := range []string{
		"MUST read",
		"interview",
		"面试",
		"receivedAt",
		"sentAt",
		"收到后三天内",
		"收到后 3 天内",
		"72 hours",
		"readError",
	} {
		if !strings.Contains(prompt, required) {
			t.Fatalf("prompt does not contain %q", required)
		}
	}
}

func TestDshAdapterUsesNativeHeadlessContract(t *testing.T) {
	adapter, err := ForProvider(ProviderDsh)
	if err != nil {
		t.Fatalf("resolve dsh adapter: %v", err)
	}
	request := RunRequest{BinaryPath: "/usr/local/bin/dsh", WorkDir: "/tmp/run", Prompt: "organize"}
	invocation := adapter.Build(request)
	want := []string{"headless", "--json", "--permission-mode", "workspace-write", "--approval-policy", "never", "-"}
	if invocation.Path != request.BinaryPath || invocation.Stdin != request.Prompt {
		t.Fatalf("unexpected dsh invocation: %#v", invocation)
	}
	if strings.Join(invocation.Args, " ") != strings.Join(want, " ") {
		t.Fatalf("dsh args = %#v, want %#v", invocation.Args, want)
	}
}

func TestSafeEnvironmentForwardsNativeProviderAndProxyVariablesOnly(t *testing.T) {
	t.Setenv("DSH_PROFILE", "work")
	t.Setenv("HTTPS_PROXY", "http://127.0.0.1:7890")
	t.Setenv("OPENROUTER_API_KEY", "must-not-leak")
	t.Setenv("UNRELATED_SECRET", "must-not-leak")
	environment := safeEnvironment([]string{"CATENDAR_AI_SYNC_TOKEN=session"})
	joined := strings.Join(environment, "\n")
	for _, expected := range []string{"DSH_PROFILE=work", "HTTPS_PROXY=http://127.0.0.1:7890", "CATENDAR_AI_SYNC_TOKEN=session"} {
		if !strings.Contains(joined, expected) {
			t.Fatalf("environment lost %q", expected)
		}
	}
	if strings.Contains(joined, "OPENROUTER_API_KEY") || strings.Contains(joined, "UNRELATED_SECRET") {
		t.Fatal("environment leaked an unrelated secret")
	}
}

func TestRunnerCancellationStopsSpawnedHelpers(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix process groups are used on this test host")
	}
	dir := t.TempDir()
	script := filepath.Join(dir, "agent.sh")
	if err := os.WriteFile(script, []byte("#!/bin/sh\ntouch started\n(sleep 1; touch leaked) &\nwait\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	adapter, err := ForProvider(ProviderCodex)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		done <- (Runner{}).Run(ctx, adapter, RunRequest{BinaryPath: script, WorkDir: dir, Prompt: "wait"}, nil)
	}()
	deadline := time.Now().Add(3 * time.Second)
	for {
		if _, err := os.Stat(filepath.Join(dir, "started")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			cancel()
			t.Fatal("agent did not start")
		}
		time.Sleep(20 * time.Millisecond)
	}
	cancel()
	if err := <-done; err == nil {
		t.Fatal("cancelled agent returned no error")
	}
	time.Sleep(1200 * time.Millisecond)
	if _, err := os.Stat(filepath.Join(dir, "leaked")); err == nil {
		t.Fatal("spawned helper survived cancellation")
	}
}
