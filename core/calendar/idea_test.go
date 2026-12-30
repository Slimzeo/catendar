package calendar

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

func TestUnscheduledIdeaSurvivesReopenAndTrashRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "calendar.db")
	s := testServiceAt(t, path)
	ctx := context.Background()
	now := boardTestTime(2026, time.March, 2)
	s.now = func() time.Time { return now }
	const note = "  Separate desktop and cloud\n\nKeep the README useful.  "
	idea, err := s.CreateIdea(ctx, note)
	if err != nil {
		t.Fatal(err)
	}
	if idea.Title != "Separate desktop and cloud" || idea.Description != note || idea.Start != "" {
		t.Fatal(idea)
	}
	if _, err := s.CreateIdea(ctx, " \n\t"); err == nil {
		t.Fatal("empty idea accepted")
	}
	if err := s.db.Close(); err != nil {
		t.Fatal(err)
	}
	s = testServiceAt(t, path)
	s.now = func() time.Time { return now }
	list, err := s.GetIdeas(ctx)
	if err != nil || len(list) != 1 || list[0].ID != idea.ID || list[0].Description != note {
		t.Fatalf("ideas=%+v err=%v", list, err)
	}
	board, err := s.GetBoardEvents(ctx, "2026-03-02")
	if err != nil || len(board) != 0 {
		t.Fatalf("unplanned note on board: %v (%v)", board, err)
	}
	item, err := s.MoveIdeaToTrash(ctx, idea.ID)
	if err != nil || !item.FromIdea {
		t.Fatalf("trash item=%+v err=%v", item, err)
	}
	list, err = s.GetIdeas(ctx)
	if err != nil || len(list) != 0 {
		t.Fatal(list, err)
	}
	trash, err := s.GetTrash(ctx)
	if err != nil || len(trash) != 1 || !trash[0].FromIdea {
		t.Fatal(trash, err)
	}
	if _, err := s.RestoreIdeaToBoard(ctx, idea.ID, "2026-03-05"); err == nil {
		t.Fatal("restored trashed idea to Board")
	}
	rescued, err := s.RestoreTaskFromTrash(ctx, idea.ID)
	if err != nil || rescued.ID != idea.ID || rescued.Description != note || rescued.Start != "" {
		t.Fatal(rescued, err)
	}
	list, err = s.GetIdeas(ctx)
	if err != nil || len(list) != 1 {
		t.Fatal(list, err)
	}
	planned, err := s.RestoreIdeaToBoard(ctx, idea.ID, "2026-03-05")
	if err != nil || planned.ID != idea.ID || planned.Phase != PhaseTodo || planned.Start != "2026-03-05T00:00:00" {
		t.Fatal(planned, err)
	}
	if _, err := s.RestoreIdeaToBoard(ctx, idea.ID, "2026-03-05"); err == nil {
		t.Fatal("repeat promotion accepted")
	}
	month, err := s.GetEventsByDateRange(ctx, "2026-03-01", "2026-03-31")
	if err != nil || len(month) != 1 || month[0].ID != idea.ID {
		t.Fatal(month, err)
	}
	board, err = s.GetBoardEvents(ctx, "2026-03-05")
	if err != nil || len(board) != 1 || board[0].ID != idea.ID {
		t.Fatal(board, err)
	}
}

func TestParkingTaskPreservesHistoryFieldsAndEdges(t *testing.T) {
	s := testService(t)
	ctx := context.Background()
	now := boardTestTime(2026, time.March, 2)
	s.now = func() time.Time { return now }
	first, day, later := "2026-03-01", "2026-03-02", "2026-03-04"
	id := insertBoardTestEvent(t, s.db, "Plan", first+"T00:00:00", PhaseProgressing, "Description", "A result", "2026-03-10", first+" 10:00:00")
	other := insertBoardTestEvent(t, s.db, "Ship", day+"T00:00:00", PhaseTodo, "", "", "", day+" 10:00:00")
	if err := SeedBoard(ctx, s.db, now); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddTaskDependency(ctx, id, other); err != nil {
		t.Fatal(err)
	}
	parked, err := s.MoveTaskToIdeas(ctx, id, day)
	if err != nil || parked.ID != id || parked.Result != "A result" {
		t.Fatal(parked, err)
	}
	if _, err := s.MoveTaskToTrash(ctx, id, first); err == nil {
		t.Fatal("stale historical card moved parked task to Trash")
	}
	if _, err := s.SetBoardEventPhase(ctx, id, PhaseDone, first); err == nil {
		t.Fatal("stale board edited parked task")
	}
	for _, d := range []string{day, later, first} {
		rows, err := s.GetBoardEvents(ctx, d)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, r := range rows {
			if r.ID == id {
				found = true
			}
		}
		if found != (d == first) {
			t.Fatalf("day %s contains task = %v", d, found)
		}
	}
	organized, err := s.GetOrganizeContext(ctx, day)
	if err != nil || len(organized.Tasks) != 1 || len(organized.Tasks[0].Prerequisites) != 0 {
		t.Fatal(organized, err)
	}
	_, err = s.ApplyOrganizePlan(ctx, day, OrganizePlan{RemoveDependencies: []OrganizeEdge{{PrerequisiteID: id, DependentID: other}}})
	if err == nil {
		t.Fatal("organize changed a parked task's saved chain")
	}
	if _, err := s.MoveIdeaToTrash(ctx, id); err != nil {
		t.Fatal(err)
	}
	if _, err := s.RestoreTaskFromTrash(ctx, id); err != nil {
		t.Fatal(err)
	}
	now = boardTestTime(2026, time.March, 4)
	card, err := s.RestoreIdeaToBoard(ctx, id, later)
	if err != nil || card.ID != id || card.Phase != PhaseProgressing || card.Description != "Description" || card.Result != "A result" || card.Deadline != "2026-03-10" {
		t.Fatal(card, err)
	}
	rows, err := s.GetBoardEvents(ctx, day)
	if err != nil || len(rows) != 1 || rows[0].ID != other {
		t.Fatal("parked gap lost", rows, err)
	}
	graph, err := s.GetTaskGraph(ctx, later)
	if err != nil || len(graph.Dependencies) != 1 || !graph.Dependencies[0].Prerequisite.OnBoard {
		t.Fatal(graph, err)
	}
}

func TestDoneTaskCanReturnFromTrashOnALaterDay(t *testing.T) {
	s := testService(t)
	ctx := context.Background()
	now := boardTestTime(2026, time.March, 2)
	s.now = func() time.Time { return now }
	card, err := s.CreateEvent(ctx, EventInput{Title: "Done", Start: "2026-03-02T00:00:00", Phase: PhaseDone})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.MoveTaskToTrash(ctx, card.ID, "2026-03-02"); err != nil {
		t.Fatal(err)
	}
	now = boardTestTime(2026, time.March, 4)
	back, err := s.RestoreTaskFromTrash(ctx, card.ID)
	if err != nil || back.ID != card.ID || back.Phase != PhaseDone {
		t.Fatal(back, err)
	}
	rows, err := s.GetBoardEvents(ctx, "2026-03-04")
	if err != nil || len(rows) != 1 || rows[0].ID != card.ID {
		t.Fatal(rows, err)
	}
}
