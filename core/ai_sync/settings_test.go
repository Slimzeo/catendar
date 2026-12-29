package ai_sync

import (
	"context"
	"errors"
	"os"
	"testing"
)

func TestReadingPreferencesDoesNotLaunchAgents(t *testing.T) {
	ctx := context.Background()
	service, _ := newOrganizeTestService(t, "exit 1")
	path := writeFakeAgent(t, `touch "$0.started"
echo test-version`)
	settings := Settings{Provider: "claude", CodexPath: path, ClaudePath: path, DshPath: path}
	if err := service.SaveSettings(ctx, settings); err != nil {
		t.Fatal(err)
	}
	prefs, err := service.GetAgentPreferences(ctx)
	if err != nil || prefs.Settings != settings || len(prefs.Agents) != 3 {
		t.Fatalf("preferences: %+v, error: %v", prefs, err)
	}
	for _, executable := range prefs.Agents {
		if !executable.Installed || executable.Path != path {
			t.Fatalf("executable detection: %+v", executable)
		}
	}
	if _, err := os.Stat(path + ".started"); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("preferences launched a subprocess or marker check failed: %v", err)
	}

	full, err := service.GetAgentConfiguration(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, executable := range full.Agents {
		if executable.Version != "test-version" {
			t.Fatalf("full configuration lost version: %+v", executable)
		}
	}
}
