package ai_sync

import (
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	synccli "catendar-wails/core/ai_sync/cli"
	"catendar-wails/core/calendar"

	_ "github.com/mattn/go-sqlite3"
)

func newOrganizeTestService(t *testing.T, agentScript string) (*Service, *calendar.Service) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("shell-based fake agent is used on Unix test hosts")
	}
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "organize.db"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	if _, err := db.Exec(`
		CREATE TABLE events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			title TEXT NOT NULL, start TEXT NOT NULL, end TEXT,
			color TEXT NOT NULL, all_day INTEGER NOT NULL DEFAULT 1,
			description TEXT NOT NULL DEFAULT '', result TEXT NOT NULL DEFAULT '',
			bold INTEGER NOT NULL DEFAULT 0, phase TEXT NOT NULL DEFAULT 'todo',
			deadline TEXT NOT NULL DEFAULT '', registrations TEXT NOT NULL DEFAULT '[]',
			source_type TEXT NOT NULL DEFAULT '', source_account_id TEXT NOT NULL DEFAULT '',
			source_message_id TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT '',
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE ai_settings (
			id INTEGER PRIMARY KEY CHECK (id = 1),
			provider TEXT NOT NULL DEFAULT 'codex',
			codex_path TEXT NOT NULL DEFAULT '',
			claude_path TEXT NOT NULL DEFAULT '',
			dsh_path TEXT NOT NULL DEFAULT ''
		);
		INSERT INTO ai_settings (id) VALUES (1);
	`); err != nil {
		t.Fatal(err)
	}
	if err := calendar.SeedBoard(context.Background(), db, time.Now()); err != nil {
		t.Fatal(err)
	}
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cal := calendar.NewService(db)
	service := NewService(db, nil, cal, executable)
	t.Cleanup(service.Shutdown)
	path := writeFakeAgent(t, agentScript)
	if err := service.SaveSettings(context.Background(), Settings{Provider: "codex", CodexPath: path}); err != nil {
		t.Fatal(err)
	}
	return service, cal
}

func writeFakeAgent(t *testing.T, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "fake-agent")
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func createOrganizeTask(t *testing.T, cal *calendar.Service, title, description string) calendar.Event {
	t.Helper()
	day := time.Now().Format("2006-01-02")
	event, err := cal.CreateEvent(context.Background(), calendar.EventInput{
		Title:       title,
		Start:       day + "T00:00:00",
		End:         day + "T00:00:00",
		Color:       "#7663b5",
		AllDay:      true,
		Description: description,
		Phase:       calendar.PhaseTodo,
	})
	if err != nil {
		t.Fatal(err)
	}
	return *event
}

func waitOrganizeDone(t *testing.T, service *Service) OrganizeStatus {
	t.Helper()
	service.organizeMu.Lock()
	done := service.organizeDone
	service.organizeMu.Unlock()
	if done == nil {
		t.Fatal("organize run did not expose a completion channel")
	}
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("organize run did not finish")
	}
	return service.GetOrganizeStatus()
}

func TestStartOrganizeBlocksDuplicatesAndCancelsCleanly(t *testing.T) {
	service, cal := newOrganizeTestService(t, "exec sleep 30")
	createOrganizeTask(t, cal, "Organize me", "keep me safe")
	day := time.Now().Format("2006-01-02")

	first, err := service.StartOrganize(context.Background(), day, "Order these tasks")
	if err != nil {
		t.Fatalf("start organize: %v", err)
	}
	if first.State != StateRunning || first.Message != "AI organizing…" || first.Day != day {
		t.Fatalf("unexpected running status: %#v", first)
	}
	if _, err := service.StartOrganize(context.Background(), day, "send it twice"); err == nil {
		t.Fatal("duplicate organize start was accepted")
	}
	if !service.CancelOrganize() {
		t.Fatal("running organize did not accept cancellation")
	}
	status := waitOrganizeDone(t, service)
	if status.State != StateCancelled || status.Message != "Cancelled" {
		t.Fatalf("cancelled status = %#v", status)
	}
}

func TestOrganizeFailureAndNoChangeCompletion(t *testing.T) {
	service, cal := newOrganizeTestService(t, "echo 'provider unavailable' >&2\nexit 9")
	createOrganizeTask(t, cal, "Failure task", "")
	day := time.Now().Format("2006-01-02")
	if _, err := service.StartOrganize(context.Background(), day, "try to organize"); err != nil {
		t.Fatalf("start organize: %v", err)
	}
	status := waitOrganizeDone(t, service)
	if status.State != StateFailed || !strings.Contains(status.Message, "provider unavailable") {
		t.Fatalf("failed status = %#v", status)
	}

	okService, okCalendar := newOrganizeTestService(t, "exit 0")
	createOrganizeTask(t, okCalendar, "Nothing to do", "")
	if _, err := okService.StartOrganize(context.Background(), day, "review only"); err != nil {
		t.Fatalf("start no-op organize: %v", err)
	}
	status = waitOrganizeDone(t, okService)
	if status.State != StateSucceeded || status.Message != "No changes needed" {
		t.Fatalf("no-change status = %#v", status)
	}
}

func TestOrganizeCapabilityAppliesOnePlanAndRejectsHistoryCommands(t *testing.T) {
	service, cal := newOrganizeTestService(t, "exit 0")
	task := createOrganizeTask(t, cal, "Capability task", "old description")
	day := time.Now().Format("2006-01-02")
	contextData, err := cal.GetOrganizeContext(context.Background(), day)
	if err != nil {
		t.Fatal(err)
	}
	var current calendar.OrganizeTask
	for _, candidate := range contextData.Tasks {
		if candidate.ID == task.ID {
			current = candidate
		}
	}
	if current.ID != task.ID {
		t.Fatalf("created task missing from organize context: %#v", contextData.Tasks)
	}

	state := &organizeRunState{day: day}
	request := func(command string, payload any) (any, error) {
		encoded, err := json.Marshal(payload)
		if err != nil {
			t.Fatal(err)
		}
		return service.handleOrganizeCLIRequest(context.Background(), state, synccli.Request{Command: command, Payload: encoded})
	}
	if _, err := request("tasks.snapshot", synccli.TasksDayRequest{Day: day}); err != nil {
		t.Fatalf("snapshot: %v", err)
	}
	if _, err := request("tasks.snapshot", synccli.TasksDayRequest{Day: "1999-01-01"}); err == nil {
		t.Fatal("organize snapshot accepted another day")
	}
	if _, err := request("conversations.list", map[string]string{}); err == nil {
		t.Fatal("organize session exposed a conversation command")
	}

	title := "Capability renamed"
	plan := calendar.OrganizePlan{
		Day: day,
		Changes: []calendar.OrganizeChange{{
			EventID:   task.ID,
			UpdatedAt: current.UpdatedAt.Format(time.RFC3339Nano),
			Title:     &title,
		}},
	}
	if _, err := request("tasks.apply-plan", plan); err != nil {
		t.Fatalf("apply plan: %v", err)
	}
	if _, err := request("tasks.apply-plan", plan); err == nil {
		t.Fatal("organize session applied a second plan")
	}
	board, err := cal.GetBoardEvents(context.Background(), day)
	if err != nil {
		t.Fatal(err)
	}
	for _, event := range board {
		if event.ID == task.ID && event.Title != title {
			t.Fatalf("organize title not saved: %#v", event)
		}
	}
}

func TestOrganizePromptOnlyContainsSelectedDayContext(t *testing.T) {
	service, cal := newOrganizeTestService(t, "exit 0")
	today := time.Now().Format("2006-01-02")
	yesterday := time.Now().AddDate(0, 0, -1).Format("2006-01-02")
	createOrganizeTask(t, cal, "Today visible task", "today description")
	_, err := cal.CreateEvent(context.Background(), calendar.EventInput{
		Title: "Unrelated older task", Start: yesterday + "T00:00:00", End: yesterday + "T00:00:00",
		Color: "#7663b5", AllDay: true, Description: "older description", Phase: calendar.PhaseDone,
	})
	if err != nil {
		t.Fatal(err)
	}
	contextData, err := service.calendar.GetOrganizeContext(context.Background(), today)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(contextData)
	if err != nil {
		t.Fatal(err)
	}
	prompt := organizePrompt("./catendar-cli", today, string(encoded), "Reorder today by dependency", time.Now())
	if !strings.Contains(prompt, "Today visible task") || !strings.Contains(prompt, today) ||
		!strings.Contains(prompt, "Reorder today by dependency") {
		t.Fatalf("prompt lost selected-day context: %s", prompt)
	}
	if strings.Contains(prompt, "Unrelated older task") {
		t.Fatal("prompt included a task from another day")
	}
	if strings.Contains(prompt, "TOP SECRET") || strings.Contains(prompt, "conversation_sync_settings") {
		t.Fatal("prompt included conversation history")
	}
	if !strings.Contains(prompt, "tasks apply-plan") || !strings.Contains(prompt, "Never permanently delete") ||
		!strings.Contains(prompt, "\"reorders\"") || !strings.Contains(prompt, "previousIds") {
		t.Fatal("prompt lost the organize safety or capability contract")
	}
	if _, err := service.StartOrganize(context.Background(), today, "verify boundary"); err != nil {
		t.Fatalf("start organize without conversation tables: %v", err)
	}
	status := waitOrganizeDone(t, service)
	if status.State != StateSucceeded {
		t.Fatalf("unexpected organize status: %#v", status)
	}
}

func TestStartOrganizePassesInstructionAndSelectedDayContextThroughRunner(t *testing.T) {
	capture := filepath.Join(t.TempDir(), "captured-prompt.txt")
	quotedCapture := "'" + strings.ReplaceAll(capture, "'", "'\\''") + "'"
	service, cal := newOrganizeTestService(t, "cat > "+quotedCapture+"\nexit 0")
	day := time.Now().Format("2006-01-02")
	selected := createOrganizeTask(t, cal, "Runtime selected task", "selected-day detail 保留原文")
	olderDay := time.Now().AddDate(0, 0, -10).Format("2006-01-02")
	if _, err := cal.CreateEvent(context.Background(), calendar.EventInput{
		Title: "Unrelated older done task", Start: olderDay + "T00:00:00", End: olderDay + "T00:00:00",
		Color: "#7663b5", AllDay: true, Description: "older private detail", Phase: calendar.PhaseDone,
	}); err != nil {
		t.Fatal(err)
	}
	instruction := "按依赖顺序整理今天的任务，不要修改描述"
	if _, err := service.StartOrganize(context.Background(), day, instruction); err != nil {
		t.Fatalf("start organize: %v", err)
	}
	status := waitOrganizeDone(t, service)
	if status.State != StateSucceeded {
		t.Fatalf("unexpected organize status: %#v", status)
	}
	promptBytes, err := os.ReadFile(capture)
	if err != nil {
		t.Fatalf("read captured prompt: %v", err)
	}
	prompt := string(promptBytes)
	for _, expected := range []string{
		instruction, selected.Title, selected.Description, day, "tasks apply-plan",
		"./catendar-cli cli graph preview --day " + day,
		"./catendar-cli cli graph apply --day " + day,
		`"mode": "daily"`,
	} {
		if !strings.Contains(prompt, expected) {
			t.Fatalf("captured prompt is missing %q", expected)
		}
	}
	for _, excluded := range []string{"Unrelated older done task", "older private detail"} {
		if strings.Contains(prompt, excluded) {
			t.Fatalf("captured prompt leaked %q", excluded)
		}
	}
}
