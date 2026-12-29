package calendar

import (
	"context"
	"strings"
	"testing"
	"time"
)

func organizeTestPointer(value string) *string { return &value }

func organizeTestBool(value bool) *bool { return &value }

func organizeContextTask(t *testing.T, contextData OrganizeContext, id int64) OrganizeTask {
	t.Helper()
	for _, task := range contextData.Tasks {
		if task.ID == id {
			return task
		}
	}
	t.Fatalf("task %d missing from organize context", id)
	return OrganizeTask{}
}

func TestApplyOrganizePlanIsAtomicAndRejectsStaleSnapshots(t *testing.T) {
	service, first, second := graphTestService(t, "2026-03-02")
	ctx := context.Background()
	if _, err := service.AddTaskDependency(ctx, first, second); err != nil {
		t.Fatalf("seed dependency: %v", err)
	}

	initial, err := service.GetOrganizeContext(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read organize context: %v", err)
	}
	firstTask := organizeContextTask(t, initial, first)
	secondTask := organizeContextTask(t, initial, second)
	if len(firstTask.Dependents) != 1 || firstTask.Dependents[0].ID != second {
		t.Fatalf("outgoing dependency missing: %#v", firstTask.Dependents)
	}

	result, err := service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		Day: "2026-03-02",
		Changes: []OrganizeChange{
			{
				EventID:     first,
				UpdatedAt:   firstTask.UpdatedAt.Format("2006-01-02T15:04:05.999999999Z07:00"),
				Title:       organizeTestPointer("Renamed prerequisite"),
				Description: organizeTestPointer("rewritten description"),
			},
			{
				EventID:   second,
				UpdatedAt: secondTask.UpdatedAt.Format("2006-01-02T15:04:05.999999999Z07:00"),
				Phase:     organizeTestPointer(PhaseProgressing),
			},
		},
	})
	if err != nil {
		t.Fatalf("apply organize plan: %v", err)
	}
	if result.Changed != 2 {
		t.Fatalf("changed = %d, want 2", result.Changed)
	}

	// A later manual edit invalidates an older organize snapshot. The entire
	// plan must roll back, including the otherwise valid second task change.
	stale, err := service.GetOrganizeContext(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read stale snapshot: %v", err)
	}
	staleFirst := organizeContextTask(t, stale, first)
	staleSecond := organizeContextTask(t, stale, second)
	service.now = func() time.Time { return boardTestTime(2026, time.March, 2).Add(5 * time.Minute) }
	if _, err := service.UpdateEvent(ctx, first, EventInput{
		Title:       "Manual rename",
		Start:       staleFirst.Start,
		Color:       staleFirst.Color,
		AllDay:      staleFirst.AllDay,
		Description: staleFirst.Description,
		Bold:        staleFirst.Bold,
		Phase:       staleFirst.Phase,
		BoardDay:    "2026-03-02",
	}); err != nil {
		t.Fatalf("manual edit: %v", err)
	}
	_, err = service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		Changes: []OrganizeChange{
			{EventID: first, UpdatedAt: staleFirst.UpdatedAt.Format("2006-01-02T15:04:05.999999999Z07:00"), Title: organizeTestPointer("Stale rename")},
			{EventID: second, UpdatedAt: staleSecond.UpdatedAt.Format("2006-01-02T15:04:05.999999999Z07:00"), Phase: organizeTestPointer(PhaseDone)},
		},
	})
	if err == nil || !strings.Contains(err.Error(), "changed since") {
		t.Fatalf("stale plan error = %v", err)
	}
	after, err := service.GetBoardEvents(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read board after rollback: %v", err)
	}
	for _, event := range after {
		if event.ID == first && event.Title != "Manual rename" {
			t.Fatalf("stale plan overwrote a manual edit: %#v", event)
		}
		if event.ID == second && event.Phase != PhaseProgressing {
			t.Fatalf("atomic rollback kept a later change: %#v", event)
		}
	}

	// A plan that would create a cycle also changes nothing.
	beforeCycle, err := service.GetOrganizeContext(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read cycle snapshot: %v", err)
	}
	task := organizeContextTask(t, beforeCycle, second)
	_, err = service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		Changes: []OrganizeChange{
			{EventID: second, UpdatedAt: task.UpdatedAt.Format("2006-01-02T15:04:05.999999999Z07:00"), Description: organizeTestPointer("should roll back")},
		},
		AddDependencies: []OrganizeEdge{{PrerequisiteID: second, DependentID: first}},
	})
	if err == nil || !strings.Contains(err.Error(), "cycle") {
		t.Fatalf("cycle plan error = %v", err)
	}
	afterCycle, err := service.GetBoardEvents(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read board after cycle rollback: %v", err)
	}
	for _, event := range afterCycle {
		if event.ID == second && event.Description == "should roll back" {
			t.Fatal("cycle plan partially applied")
		}
	}
}

func TestApplyOrganizePlanCanDiscardAndEditDependencies(t *testing.T) {
	service, first, second := graphTestService(t, "2026-03-02")
	ctx := context.Background()
	contextData, err := service.GetOrganizeContext(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read organize context: %v", err)
	}
	firstTask := organizeContextTask(t, contextData, first)
	secondTask := organizeContextTask(t, contextData, second)

	result, err := service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		Changes: []OrganizeChange{
			{EventID: second, UpdatedAt: secondTask.UpdatedAt.Format("2006-01-02T15:04:05.999999999Z07:00"), Discard: organizeTestBool(true)},
		},
		AddDependencies: []OrganizeEdge{{PrerequisiteID: first, DependentID: second}},
	})
	if err == nil {
		t.Fatal("plan linked a task it was discarding")
	}
	_ = result

	result, err = service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		Changes: []OrganizeChange{
			{EventID: second, UpdatedAt: secondTask.UpdatedAt.Format("2006-01-02T15:04:05.999999999Z07:00"), Discard: organizeTestBool(true)},
		},
	})
	if err != nil {
		t.Fatalf("discard through organize: %v", err)
	}
	if result.Discarded != 1 {
		t.Fatalf("discarded = %d", result.Discarded)
	}
	board, err := service.GetBoardEvents(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read board: %v", err)
	}
	if len(board) != 1 || board[0].ID != first {
		t.Fatalf("discarded task still active: %#v", board)
	}

	// A discarded task cannot be newly linked, but an existing relation may be
	// removed explicitly.
	if _, err := service.AddTaskDependency(ctx, first, second); err == nil {
		t.Fatal("linked a discarded task")
	}
	_ = firstTask
}

func TestApplyOrganizePlanSupportsEdgeOnlyChanges(t *testing.T) {
	service, first, second := graphTestService(t, "2026-03-02")
	ctx := context.Background()
	result, err := service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		AddDependencies: []OrganizeEdge{{PrerequisiteID: first, DependentID: second}},
	})
	if err != nil {
		t.Fatalf("apply edge-only plan: %v", err)
	}
	if result.EdgesAdded != 1 || result.Changed != 0 {
		t.Fatalf("edge-only result = %#v", result)
	}
	graph, err := service.GetTaskGraph(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read graph: %v", err)
	}
	if len(graph.Dependencies) != 1 || graph.Dependencies[0].Prerequisite.ID != first {
		t.Fatalf("edge-only dependency missing: %#v", graph.Dependencies)
	}
	result, err = service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		RemoveDependencies: []OrganizeEdge{{PrerequisiteID: first, DependentID: second}},
	})
	if err != nil || result.EdgesRemoved != 1 {
		t.Fatalf("remove edge-only plan: %#v %v", result, err)
	}
}

func organizeColumnIDs(t *testing.T, contextData OrganizeContext, phase string) []int64 {
	t.Helper()
	for _, column := range contextData.Columns {
		if column.Phase == phase {
			return append([]int64(nil), column.EventIDs...)
		}
	}
	t.Fatalf("column %s missing from organize context", phase)
	return nil
}

func organizeEdgeCount(t *testing.T, service *Service, prerequisiteID, dependentID int64) int {
	t.Helper()
	var count int
	if err := service.db.QueryRow(`
		SELECT COUNT(*) FROM task_edges WHERE prerequisite_id = ? AND dependent_id = ?
	`, prerequisiteID, dependentID).Scan(&count); err != nil {
		t.Fatalf("count dependency: %v", err)
	}
	return count
}

func TestApplyOrganizePlanReordersCompletePriorityColumnsAndCarry(t *testing.T) {
	service, first, second := graphTestService(t, "2026-03-02")
	ctx := context.Background()
	contextData, err := service.GetOrganizeContext(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read context: %v", err)
	}
	previous := organizeColumnIDs(t, contextData, PhaseTodo)
	if len(previous) != 2 || previous[0] != first || previous[1] != second {
		t.Fatalf("unexpected context column: %#v", previous)
	}
	result, err := service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		Reorders: []OrganizeReorder{{
			Phase: PhaseTodo, PreviousIDs: previous, EventIDs: []int64{second, first},
		}},
	})
	if err != nil {
		t.Fatalf("reorder plan: %v", err)
	}
	if result.Reordered != 1 {
		t.Fatalf("reordered = %d", result.Reordered)
	}
	board, err := service.GetBoardEvents(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read reordered board: %v", err)
	}
	if len(board) != 2 || board[0].ID != second || board[1].ID != first {
		t.Fatalf("priority order was not saved: %#v", board)
	}

	// A no-op reorder succeeds without pretending to have changed a column.
	result, err = service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		Reorders: []OrganizeReorder{{
			Phase: PhaseTodo, PreviousIDs: []int64{second, first}, EventIDs: []int64{second, first},
		}},
	})
	if err != nil || result.Reordered != 0 {
		t.Fatalf("no-op reorder = %#v, %v", result, err)
	}

	// The next local day carries the selected day's priority snapshot.
	service.now = func() time.Time { return boardTestTime(2026, time.March, 3) }
	carried, err := service.GetBoardEvents(ctx, "2026-03-03")
	if err != nil {
		t.Fatalf("read carried board: %v", err)
	}
	if len(carried) != 2 || carried[0].ID != second || carried[1].ID != first {
		t.Fatalf("next day did not carry priority order: %#v", carried)
	}
}

func TestApplyOrganizePlanRejectsStaleManualReorderAndRollsBackText(t *testing.T) {
	service, first, second := graphTestService(t, "2026-03-02")
	ctx := context.Background()
	contextData, err := service.GetOrganizeContext(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read context: %v", err)
	}
	previous := organizeColumnIDs(t, contextData, PhaseTodo)
	firstTask := organizeContextTask(t, contextData, first)
	if err := service.ReorderBoardEvent(ctx, "2026-03-02", PhaseTodo, second, first); err != nil {
		t.Fatalf("manual reorder: %v", err)
	}
	_, err = service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		Changes: []OrganizeChange{{
			EventID: first, UpdatedAt: firstTask.UpdatedAt.Format(time.RFC3339Nano),
			Title: organizeTestPointer("stale text must roll back"),
		}},
		Reorders: []OrganizeReorder{{
			Phase: PhaseTodo, PreviousIDs: previous, EventIDs: []int64{first, second},
		}},
	})
	if err == nil || !strings.Contains(err.Error(), "order changed") {
		t.Fatalf("stale reorder error = %v", err)
	}
	board, err := service.GetBoardEvents(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read board: %v", err)
	}
	if len(board) != 2 || board[0].ID != second || board[1].ID != first {
		t.Fatalf("stale plan changed manual priority: %#v", board)
	}
	for _, event := range board {
		if event.ID == first && event.Title != "First prerequisite" {
			t.Fatalf("stale plan applied text: %#v", event)
		}
	}
}

func TestApplyOrganizePlanRejectsInvalidReorderAtomically(t *testing.T) {
	service, first, second := graphTestService(t, "2026-03-02")
	ctx := context.Background()
	contextData, err := service.GetOrganizeContext(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read context: %v", err)
	}
	previous := organizeColumnIDs(t, contextData, PhaseTodo)
	firstTask := organizeContextTask(t, contextData, first)
	for name, target := range map[string][]int64{
		"duplicate":  {second, second},
		"off-board":  {second, 99999},
		"incomplete": {first},
	} {
		_, err := service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
			Changes: []OrganizeChange{{
				EventID: first, UpdatedAt: firstTask.UpdatedAt.Format(time.RFC3339Nano),
				Description: organizeTestPointer("invalid reorder text " + name),
			}},
			Reorders: []OrganizeReorder{{
				Phase: PhaseTodo, PreviousIDs: previous, EventIDs: target,
			}},
		})
		if err == nil {
			t.Fatalf("%s reorder was accepted", name)
		}
		board, err := service.GetBoardEvents(ctx, "2026-03-02")
		if err != nil {
			t.Fatalf("read board after %s: %v", name, err)
		}
		for _, event := range board {
			if event.ID == first && strings.Contains(event.Description, "invalid reorder text") {
				t.Fatalf("%s reorder partially applied: %#v", name, event)
			}
		}
	}
}

func TestApplyOrganizePlanCombinesDiscardPhaseAndReorder(t *testing.T) {
	service, first, second := graphTestService(t, "2026-03-02")
	day := "2026-03-02"
	third := insertBoardTestEvent(t, service.db, "Third task", day+"T00:00:00", PhaseTodo, "", "", "", day+" 00:32:00")
	fourth := insertBoardTestEvent(t, service.db, "Fourth task", day+"T00:00:00", PhaseTodo, "", "", "", day+" 00:33:00")
	ctx := context.Background()
	contextData, err := service.GetOrganizeContext(ctx, day)
	if err != nil {
		t.Fatalf("read context: %v", err)
	}
	previous := organizeColumnIDs(t, contextData, PhaseTodo)
	if len(previous) != 4 {
		t.Fatalf("todo column = %#v", previous)
	}
	secondTask := organizeContextTask(t, contextData, second)
	fourthTask := organizeContextTask(t, contextData, fourth)
	result, err := service.ApplyOrganizePlan(ctx, day, OrganizePlan{
		Changes: []OrganizeChange{
			{EventID: second, UpdatedAt: secondTask.UpdatedAt.Format(time.RFC3339Nano), Phase: organizeTestPointer(PhaseProgressing)},
			{EventID: fourth, UpdatedAt: fourthTask.UpdatedAt.Format(time.RFC3339Nano), Discard: organizeTestBool(true)},
		},
		Reorders: []OrganizeReorder{
			{Phase: PhaseTodo, PreviousIDs: previous, EventIDs: []int64{third, first}},
			{Phase: PhaseProgressing, PreviousIDs: []int64{}, EventIDs: []int64{second}},
		},
	})
	if err != nil {
		t.Fatalf("combined plan: %v", err)
	}
	if result.Reordered != 1 || result.Discarded != 1 || result.Changed != 1 {
		t.Fatalf("combined result = %#v", result)
	}
	board, err := service.GetBoardEvents(ctx, day)
	if err != nil {
		t.Fatalf("read board: %v", err)
	}
	got := map[string][]int64{}
	for _, event := range board {
		got[event.Phase] = append(got[event.Phase], event.ID)
	}
	if len(got[PhaseTodo]) != 2 || got[PhaseTodo][0] != third || got[PhaseTodo][1] != first {
		t.Fatalf("todo after combined plan = %#v", got[PhaseTodo])
	}
	if len(got[PhaseProgressing]) != 1 || got[PhaseProgressing][0] != second {
		t.Fatalf("progressing after combined plan = %#v", got[PhaseProgressing])
	}
	trash, err := service.GetTrash(ctx)
	if err != nil || len(trash) != 1 || trash[0].ID != fourth {
		t.Fatalf("trash after combined plan = %#v, %v", trash, err)
	}

	// A target that still contains the discarded task must fail clearly and
	// roll back every change.
	contextData, err = service.GetOrganizeContext(ctx, day)
	if err != nil {
		t.Fatalf("read refreshed context: %v", err)
	}
	firstTask := organizeContextTask(t, contextData, first)
	previousTodo := organizeColumnIDs(t, contextData, PhaseTodo)
	_, err = service.ApplyOrganizePlan(ctx, day, OrganizePlan{
		Changes: []OrganizeChange{{
			EventID: first, UpdatedAt: firstTask.UpdatedAt.Format(time.RFC3339Nano),
			Title: organizeTestPointer("discard rollback text"),
		}},
		Reorders: []OrganizeReorder{{
			Phase: PhaseTodo, PreviousIDs: previousTodo, EventIDs: []int64{first, fourth},
		}},
	})
	if err == nil {
		t.Fatal("reorder including a removed task was accepted")
	}
	board, err = service.GetBoardEvents(ctx, day)
	if err != nil {
		t.Fatalf("read board after invalid reorder: %v", err)
	}
	for _, event := range board {
		if event.ID == first && event.Title == "discard rollback text" {
			t.Fatal("invalid reorder partially applied")
		}
	}
}

func TestApplyOrganizePlanRestrictsDependencyEditsToSelectedDay(t *testing.T) {
	service, first, second := graphTestService(t, "2026-03-02")
	olderA := insertBoardTestEvent(t, service.db, "Older A", "2026-02-01T00:00:00", PhaseDone, "", "", "", "2026-02-01 00:30:00")
	olderB := insertBoardTestEvent(t, service.db, "Older B", "2026-02-02T00:00:00", PhaseDone, "", "", "", "2026-02-02 00:30:00")
	olderC := insertBoardTestEvent(t, service.db, "Older C", "2026-02-03T00:00:00", PhaseDone, "", "", "", "2026-02-03 00:30:00")
	ctx := context.Background()
	if _, err := service.AddTaskDependency(ctx, olderA, olderB); err != nil {
		t.Fatalf("seed off-board dependency: %v", err)
	}
	contextData, err := service.GetOrganizeContext(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read context: %v", err)
	}
	firstTask := organizeContextTask(t, contextData, first)
	_, err = service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		Changes: []OrganizeChange{{
			EventID: first, UpdatedAt: firstTask.UpdatedAt.Format(time.RFC3339Nano),
			Title: organizeTestPointer("off-board edge rollback"),
		}},
		RemoveDependencies: []OrganizeEdge{{PrerequisiteID: olderA, DependentID: olderB}},
	})
	if err == nil || !strings.Contains(err.Error(), "outside the selected board") {
		t.Fatalf("off-board remove error = %v", err)
	}
	if count := organizeEdgeCount(t, service, olderA, olderB); count != 1 {
		t.Fatalf("off-board dependency count = %d", count)
	}
	board, err := service.GetBoardEvents(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read board: %v", err)
	}
	for _, event := range board {
		if event.ID == first && event.Title == "off-board edge rollback" {
			t.Fatal("off-board edge failure partially applied text")
		}
	}

	_, err = service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		Changes: []OrganizeChange{{
			EventID: first, UpdatedAt: firstTask.UpdatedAt.Format(time.RFC3339Nano),
			Description: organizeTestPointer("off-board add rollback"),
		}},
		AddDependencies: []OrganizeEdge{{PrerequisiteID: olderA, DependentID: olderC}},
	})
	if err == nil || !strings.Contains(err.Error(), "outside the selected board") {
		t.Fatalf("off-board add error = %v", err)
	}
	if count := organizeEdgeCount(t, service, olderA, olderC); count != 0 {
		t.Fatalf("off-board add created %d edges", count)
	}

	// A relation touching a selected-day task may be edited, including an
	// explicit off-board prerequisite. A text-only plan leaves it alone.
	if _, err := service.AddTaskDependency(ctx, olderA, first); err != nil {
		t.Fatalf("link off-board prerequisite: %v", err)
	}
	if _, err := service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		RemoveDependencies: []OrganizeEdge{{PrerequisiteID: olderA, DependentID: first}},
	}); err != nil {
		t.Fatalf("remove selected-day relation: %v", err)
	}
	if count := organizeEdgeCount(t, service, olderA, first); count != 0 {
		t.Fatalf("selected-day relation count = %d", count)
	}
	if _, err := service.AddTaskDependency(ctx, olderA, first); err != nil {
		t.Fatalf("relink off-board prerequisite: %v", err)
	}
	if _, err := service.ApplyOrganizePlan(ctx, "2026-03-02", OrganizePlan{
		Changes: []OrganizeChange{{
			EventID: second, UpdatedAt: organizeContextTask(t, mustOrganizeContext(t, service), second).UpdatedAt.Format(time.RFC3339Nano),
			Description: organizeTestPointer("text only keeps relation"),
		}},
	}); err != nil {
		t.Fatalf("text-only plan: %v", err)
	}
	if count := organizeEdgeCount(t, service, olderA, first); count != 1 {
		t.Fatalf("text-only plan removed cross-day relation: %d", count)
	}
}

func mustOrganizeContext(t *testing.T, service *Service) OrganizeContext {
	t.Helper()
	contextData, err := service.GetOrganizeContext(context.Background(), "2026-03-02")
	if err != nil {
		t.Fatalf("read organize context: %v", err)
	}
	return contextData
}
