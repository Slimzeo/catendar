package calendar

import (
	"context"
	"strings"
	"testing"
	"time"
)

func TestTrashHidesActiveWorkPreservesHistoryAndRestoresIdentity(t *testing.T) {
	service := testService(t)
	now := boardTestTime(2026, time.March, 2)
	service.now = func() time.Time { return now }
	ctx := context.Background()

	discarded := insertBoardTestEvent(t, service.db, "Discarded task", "2026-03-01T00:00:00", PhaseProgressing,
		"keep this description", "keep this result", "2026-03-09", "2026-03-01 00:30:00")
	active := insertBoardTestEvent(t, service.db, "Active task", "2026-03-02T00:00:00", PhaseTodo,
		"", "", "", "2026-03-02 00:30:00")
	if err := SeedBoard(ctx, service.db, now); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := service.AddTaskDependency(ctx, discarded, active); err != nil {
		t.Fatalf("link dependency: %v", err)
	}

	item, err := service.MoveTaskToTrash(ctx, discarded, "2026-03-02")
	if err != nil {
		t.Fatalf("move to trash: %v", err)
	}
	if item.ID != discarded || item.Phase != PhaseProgressing || item.Title != "Discarded task" {
		t.Fatalf("trash item = %#v", item)
	}
	if item.DiscardedDay != "2026-03-02" || item.OriginalDay != "2026-03-02" {
		t.Fatalf("trash dates = %#v", item)
	}
	if _, err := service.MoveTaskToTrash(ctx, discarded, "2026-03-02"); err == nil {
		t.Fatal("discarding the same task twice was accepted")
	}

	today, err := service.GetBoardEvents(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read active board: %v", err)
	}
	if len(today) != 1 || today[0].ID != active {
		t.Fatalf("discarded task remained active or removed the wrong card: %#v", today)
	}

	// The day before the discard keeps its historical card and content.
	history, err := service.GetBoardEvents(ctx, "2026-03-01")
	if err != nil {
		t.Fatalf("read historical board: %v", err)
	}
	found := false
	for _, event := range history {
		if event.ID == discarded {
			found = true
			if event.Phase != PhaseProgressing || event.Description != "keep this description" ||
				event.Result != "keep this result" || event.Deadline != "2026-03-09" {
				t.Fatalf("historical content changed: %#v", event)
			}
		}
	}
	if !found {
		t.Fatalf("pre-discard historical card disappeared: %#v", history)
	}

	// The discarded prerequisite remains explicit and blocking; trashing is not
	// completion even though the task no longer appears as a graph node.
	graph, err := service.GetTaskGraph(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read graph: %v", err)
	}
	if len(graph.Dependencies) != 1 {
		t.Fatalf("blocking relation was removed: %#v", graph.Dependencies)
	}
	dependency := graph.Dependencies[0]
	if !dependency.Prerequisite.Trashed || dependency.Prerequisite.OnBoard || dependency.Prerequisite.Phase == PhaseDone {
		t.Fatalf("trashed prerequisite was treated as completion: %#v", dependency)
	}
	if !dependency.Dependent.OnBoard {
		t.Fatalf("active dependent missing from graph: %#v", dependency)
	}

	contextData, err := service.GetOrganizeContext(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("organize context: %v", err)
	}
	if len(contextData.Tasks) != 1 || contextData.Tasks[0].ID != active {
		t.Fatalf("organize context included discarded work: %#v", contextData.Tasks)
	}
	if len(contextData.Tasks[0].Prerequisites) != 1 || !contextData.Tasks[0].Prerequisites[0].Trashed {
		t.Fatalf("organize context lost the discarded blocker: %#v", contextData.Tasks[0].Prerequisites)
	}
	if len(contextData.Excluded) != 1 || contextData.Excluded[0].ID != discarded {
		t.Fatalf("organize exclusions = %#v", contextData.Excluded)
	}

	month, err := service.GetEventsByDateRange(ctx, "2026-03-01", "2026-03-31")
	if err != nil {
		t.Fatalf("read month after discard: %v", err)
	}
	for _, event := range month {
		if event.ID == discarded {
			t.Fatal("discarded task remained in the active month")
		}
	}

	// Carry-over must not resurrect the discarded card on the next day.
	tomorrow, err := service.GetBoardEvents(ctx, "2026-03-03")
	if err != nil {
		t.Fatalf("read next board: %v", err)
	}
	for _, event := range tomorrow {
		if event.ID == discarded {
			t.Fatal("discarded task carried over")
		}
	}

	restored, err := service.RestoreTaskFromTrash(ctx, discarded)
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	if restored.ID != discarded || restored.Phase != PhaseProgressing ||
		restored.Description != "keep this description" || restored.Result != "keep this result" ||
		restored.Deadline != "2026-03-09" {
		t.Fatalf("restore changed identity or content: %#v", restored)
	}
	trash, err := service.GetTrash(ctx)
	if err != nil {
		t.Fatalf("read trash: %v", err)
	}
	if len(trash) != 0 {
		t.Fatalf("restored task remains in trash: %#v", trash)
	}
	today, err = service.GetBoardEvents(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read restored board: %v", err)
	}
	restoredFound := false
	for _, event := range today {
		if event.ID == discarded {
			restoredFound = true
			if event.Phase != PhaseProgressing {
				t.Fatalf("restored phase = %s", event.Phase)
			}
		}
	}
	if !restoredFound {
		t.Fatalf("restored task is not on today's board: %#v", today)
	}
	month, err = service.GetEventsByDateRange(ctx, "2026-03-01", "2026-03-31")
	if err != nil {
		t.Fatalf("read month after restore: %v", err)
	}
	monthRestored := false
	for _, event := range month {
		if event.ID == discarded {
			monthRestored = true
		}
	}
	if !monthRestored {
		t.Fatal("restored task did not return to the active month")
	}
	if _, err := service.RestoreTaskFromTrash(ctx, discarded); err == nil ||
		!strings.Contains(err.Error(), "not in Trash") {
		t.Fatalf("double restore error = %v", err)
	}
}
