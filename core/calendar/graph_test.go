package calendar

import (
	"context"
	"math"
	"reflect"
	"strings"
	"testing"
	"time"
)

func graphTestService(t *testing.T, day string) (*Service, int64, int64) {
	t.Helper()
	service := testService(t)
	now := boardTestTime(2026, time.March, 2)
	service.now = func() time.Time { return now }
	first := insertBoardTestEvent(t, service.db, "First prerequisite", day+"T00:00:00", PhaseTodo,
		"first description", "first result", "2026-03-05", day+" 00:30:00")
	second := insertBoardTestEvent(t, service.db, "Second task", day+"T00:00:00", PhaseTodo,
		"second description", "", "", day+" 00:31:00")
	if err := SeedBoard(context.Background(), service.db, now); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	return service, first, second
}

func TestBoardSnapshotMatchesRankedBoardAndVisibleGraph(t *testing.T) {
	const day = "2026-03-02"
	service, first, second := graphTestService(t, day)
	ctx := context.Background()
	if _, err := service.AddTaskDependency(ctx, first, second); err != nil {
		t.Fatal(err)
	}
	if err := service.SaveGraphPositions(ctx, day, []TaskPosition{{EventID: second, X: 70, Y: 80}}); err != nil {
		t.Fatal(err)
	}
	rows, err := service.GetBoardEvents(ctx, day)
	if err != nil {
		t.Fatal(err)
	}
	snapshot, err := service.GetBoardSnapshot(ctx, day)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || !reflect.DeepEqual(rows, snapshot.Events) {
		t.Fatalf("snapshot differs from ranked board: %+v", snapshot.Events)
	}
	graph := snapshot.Graph
	if graph.Day != day || len(graph.Dependencies) != 1 || !graph.Dependencies[0].Dependent.OnBoard ||
		graph.Dependencies[0].Prerequisite.ID != first || len(graph.Positions) != 1 || graph.Positions[0].EventID != second {
		t.Fatalf("wrong graph in board snapshot: %+v", graph)
	}
}

func TestGraphEdgesValidateIDsSelfDuplicatesAndCycles(t *testing.T) {
	service, first, second := graphTestService(t, "2026-03-02")
	ctx := context.Background()

	if _, err := service.AddTaskDependency(ctx, first, first); err == nil {
		t.Fatal("self dependency was accepted")
	}
	if _, err := service.AddTaskDependency(ctx, first, 99999); err == nil {
		t.Fatal("dependency to a missing task was accepted")
	}
	dependency, err := service.AddTaskDependency(ctx, first, second)
	if err != nil {
		t.Fatalf("add dependency: %v", err)
	}
	if dependency.Prerequisite.ID != first || dependency.Dependent.ID != second {
		t.Fatalf("dependency direction changed: %#v", dependency)
	}
	if _, err := service.AddTaskDependency(ctx, first, second); err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Fatalf("duplicate dependency error = %v", err)
	}
	if _, err := service.AddTaskDependency(ctx, second, first); err == nil || !strings.Contains(err.Error(), "cycle") {
		t.Fatalf("cycle dependency error = %v", err)
	}

	graph, err := service.GetTaskGraph(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read graph: %v", err)
	}
	if len(graph.Dependencies) != 1 || graph.Dependencies[0].Prerequisite.ID != first ||
		graph.Dependencies[0].Dependent.ID != second {
		t.Fatalf("graph dependencies = %#v", graph.Dependencies)
	}
	if !graph.Dependencies[0].Prerequisite.OnBoard || !graph.Dependencies[0].Dependent.OnBoard {
		t.Fatalf("visible endpoints were not marked on board: %#v", graph.Dependencies[0])
	}
	if err := service.RemoveTaskDependency(ctx, first, second); err != nil {
		t.Fatalf("remove dependency: %v", err)
	}
	if err := service.RemoveTaskDependency(ctx, first, second); err == nil {
		t.Fatal("missing dependency removal was accepted")
	}
}

func TestGraphPositionsPersistPerDayAndRejectOffBoardNodes(t *testing.T) {
	service, first, second := graphTestService(t, "2026-03-02")
	ctx := context.Background()

	if err := service.SaveGraphPositions(ctx, "2026-03-02", []TaskPosition{
		{EventID: first, X: 40, Y: 70},
		{EventID: second, X: 304, Y: 70},
	}); err != nil {
		t.Fatalf("save positions: %v", err)
	}
	graph, err := service.GetTaskGraph(ctx, "2026-03-02")
	if err != nil {
		t.Fatalf("read graph: %v", err)
	}
	if len(graph.Positions) != 2 {
		t.Fatalf("positions = %#v", graph.Positions)
	}
	if graph.Positions[0].EventID != first || graph.Positions[0].X != 40 || graph.Positions[0].Y != 70 {
		t.Fatalf("first position = %#v", graph.Positions[0])
	}

	if err := service.SaveGraphPositions(ctx, "2026-03-02", []TaskPosition{
		{EventID: first, X: 10, Y: 10},
		{EventID: first, X: 20, Y: 20},
	}); err == nil {
		t.Fatal("duplicate position ids were accepted")
	}
	if err := service.SaveGraphPositions(ctx, "2026-03-02", []TaskPosition{
		{EventID: second, X: math.NaN(), Y: 10},
	}); err == nil {
		t.Fatal("NaN position was accepted")
	}
	if err := service.SaveGraphPositions(ctx, "2026-03-02", []TaskPosition{
		{EventID: 99999, X: 10, Y: 10},
	}); err == nil {
		t.Fatal("off-board task position was accepted")
	}

	// A task explicitly scheduled for another day keeps its own position.
	future := insertBoardTestEvent(t, service.db, "Future task", "2026-03-03T00:00:00", PhaseTodo,
		"", "", "", "2026-03-02 00:32:00")
	if err := service.SaveGraphPositions(ctx, "2026-03-03", []TaskPosition{
		{EventID: future, X: 200, Y: 20},
	}); err != nil {
		t.Fatalf("save next-day position: %v", err)
	}
	futureGraph, err := service.GetTaskGraph(ctx, "2026-03-03")
	if err != nil {
		t.Fatalf("re-read future graph: %v", err)
	}
	foundFuture := false
	for _, position := range futureGraph.Positions {
		if position.EventID == future {
			foundFuture = true
			if position.X != 200 || position.Y != 20 {
				t.Fatalf("future position = %#v", position)
			}
		}
	}
	if !foundFuture {
		t.Fatalf("future position missing: %#v", futureGraph.Positions)
	}
}
