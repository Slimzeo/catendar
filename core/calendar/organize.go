package calendar

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

const (
	maxOrganizeChanges = 200
	maxOrganizeEdges   = 200
)

type OrganizeTask struct {
	Event
	Prerequisites []TaskReference `json:"prerequisites"`
	Dependents    []TaskReference `json:"dependents"`
}

type OrganizeColumn struct {
	Phase    string  `json:"phase"`
	EventIDs []int64 `json:"eventIds"`
}

// OrganizeContext contains only the selected Board day, the relations touching
// those cards, the current priority columns, and explicit discarded-task
// exclusions. No mail, chat, or other filesystem data is part of this boundary.
type OrganizeContext struct {
	Day      string           `json:"day"`
	Tasks    []OrganizeTask   `json:"tasks"`
	Columns  []OrganizeColumn `json:"columns"`
	Excluded []TaskReference  `json:"excluded"`
}

type OrganizeEdge struct {
	PrerequisiteID int64 `json:"prerequisiteId"`
	DependentID    int64 `json:"dependentId"`
}

type OrganizeChange struct {
	EventID     int64   `json:"eventId"`
	UpdatedAt   string  `json:"updatedAt"`
	Title       *string `json:"title,omitempty"`
	Description *string `json:"description,omitempty"`
	Result      *string `json:"result,omitempty"`
	Deadline    *string `json:"deadline,omitempty"`
	Phase       *string `json:"phase,omitempty"`
	Discard     *bool   `json:"discard,omitempty"`
}

type OrganizeReorder struct {
	Phase       string  `json:"phase"`
	PreviousIDs []int64 `json:"previousIds"`
	EventIDs    []int64 `json:"eventIds"`
}

type OrganizePlan struct {
	Day                string            `json:"day,omitempty"`
	Changes            []OrganizeChange  `json:"changes,omitempty"`
	AddDependencies    []OrganizeEdge    `json:"addDependencies,omitempty"`
	RemoveDependencies []OrganizeEdge    `json:"removeDependencies,omitempty"`
	Reorders           []OrganizeReorder `json:"reorders,omitempty"`
}

type OrganizeResult struct {
	Changed      int `json:"changed"`
	Discarded    int `json:"discarded"`
	EdgesAdded   int `json:"edgesAdded"`
	EdgesRemoved int `json:"edgesRemoved"`
	Reordered    int `json:"reordered"`
}

func (s *Service) GetOrganizeContext(ctx context.Context, day string) (OrganizeContext, error) {
	day, err := normalizeBoardDay(day)
	if err != nil {
		return OrganizeContext{}, err
	}
	events, err := s.GetBoardEvents(ctx, day)
	if err != nil {
		return OrganizeContext{}, err
	}
	trash, err := s.GetTrash(ctx)
	if err != nil {
		return OrganizeContext{}, err
	}
	trashed := make(map[int64]bool, len(trash))
	for _, item := range trash {
		trashed[item.ID] = true
	}

	parked, err := activeIdeaIDs(ctx, s.db)
	if err != nil {
		return OrganizeContext{}, err
	}
	tasks := make([]OrganizeTask, 0, len(events))
	visible := make(map[int64]bool, len(events))
	for _, event := range events {
		if trashed[event.ID] || parked[event.ID] {
			continue
		}
		visible[event.ID] = true
		tasks = append(tasks, OrganizeTask{Event: event, Prerequisites: []TaskReference{}, Dependents: []TaskReference{}})
	}
	dependencies, err := s.taskDependencies(ctx, s.db, visible)
	if err != nil {
		return OrganizeContext{}, err
	}
	index := make(map[int64]int, len(tasks))
	for position := range tasks {
		index[tasks[position].ID] = position
	}
	for _, dependency := range dependencies {
		if parked[dependency.Prerequisite.ID] || parked[dependency.Dependent.ID] {
			continue
		}
		if position, ok := index[dependency.Dependent.ID]; ok {
			tasks[position].Prerequisites = append(tasks[position].Prerequisites, dependency.Prerequisite)
		}
		if position, ok := index[dependency.Prerequisite.ID]; ok {
			tasks[position].Dependents = append(tasks[position].Dependents, dependency.Dependent)
		}
	}
	relevantTrash := make(map[int64]bool)
	for _, item := range trash {
		if item.OriginalDay == day {
			relevantTrash[item.ID] = true
		}
	}
	for _, dependency := range dependencies {
		if dependency.Prerequisite.Trashed {
			relevantTrash[dependency.Prerequisite.ID] = true
		}
		if dependency.Dependent.Trashed {
			relevantTrash[dependency.Dependent.ID] = true
		}
	}
	excluded := make([]TaskReference, 0, len(relevantTrash))
	for _, item := range trash {
		if !relevantTrash[item.ID] || parked[item.ID] {
			continue
		}
		excluded = append(excluded, TaskReference{
			ID: item.ID, Title: item.Title, Phase: item.Phase, Trashed: true,
		})
	}
	columns := make([]OrganizeColumn, 0, 3)
	for _, phase := range []string{PhaseTodo, PhaseProgressing, PhaseDone} {
		column := OrganizeColumn{Phase: phase, EventIDs: []int64{}}
		for _, task := range tasks {
			if task.Phase == phase {
				column.EventIDs = append(column.EventIDs, task.ID)
			}
		}
		columns = append(columns, column)
	}
	return OrganizeContext{Day: day, Tasks: tasks, Columns: columns, Excluded: excluded}, nil
}

// ApplyOrganizePlan validates every change against the board snapshot the agent
// received, then writes all task, dependency, discard, and priority changes in
// one transaction. A stale updatedAt or column order, malformed plan, or cycle
// rolls back the whole plan instead of partially overwriting newer manual edits.
func (s *Service) ApplyOrganizePlan(ctx context.Context, day string, plan OrganizePlan) (OrganizeResult, error) {
	result := OrganizeResult{}
	day, err := normalizeBoardDay(day)
	if err != nil {
		return result, err
	}
	if plan.Day != "" && plan.Day != day {
		return result, errors.New("the organize plan is for a different board day")
	}
	if len(plan.Changes) > maxOrganizeChanges {
		return result, fmt.Errorf("an organize plan may change at most %d tasks", maxOrganizeChanges)
	}
	if len(plan.AddDependencies) > maxOrganizeEdges || len(plan.RemoveDependencies) > maxOrganizeEdges {
		return result, fmt.Errorf("an organize plan may change at most %d dependencies", maxOrganizeEdges)
	}
	if len(plan.Reorders) > 10 {
		return result, errors.New("an organize plan may reorder at most 10 columns")
	}
	if len(plan.Changes) == 0 && len(plan.AddDependencies) == 0 && len(plan.RemoveDependencies) == 0 && len(plan.Reorders) == 0 {
		return result, errors.New("the organize plan is empty")
	}

	now := s.now()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return result, fmt.Errorf("begin organize plan: %w", err)
	}
	defer tx.Rollback()

	today := now.Format(dateLayout)
	events, err := boardEventsTx(ctx, tx, day, today)
	if err != nil {
		return result, err
	}
	visible := make(map[int64]Event, len(events))
	for _, event := range events {
		visible[event.ID] = event
	}
	selectedDayIDs := make(map[int64]bool, len(visible))
	for id := range visible {
		selectedDayIDs[id] = true
	}
	trashed, err := trashedEventIDs(ctx, tx)
	if err != nil {
		return result, err
	}

	parked, err := activeIdeaIDs(ctx, tx)
	if err != nil {
		return result, err
	}
	// Capture the pre-plan priority columns so a manual reorder made after the
	// prompt cannot be silently replaced by a stale plan.
	previousColumns := make(map[string][]int64, 3)
	for _, phase := range []string{PhaseTodo, PhaseProgressing, PhaseDone} {
		ids, err := orderedColumnIDs(ctx, tx, day, today, phase)
		if err != nil {
			return result, err
		}
		previousColumns[phase] = ids
	}
	reorderPhases := make(map[string]bool, len(plan.Reorders))
	for _, reorder := range plan.Reorders {
		phase, err := validatePhase(reorder.Phase)
		if err != nil {
			return result, fmt.Errorf("organize reorder: %w", err)
		}
		if reorderPhases[phase] {
			return result, errors.New("an organize plan reorders the same column more than once")
		}
		reorderPhases[phase] = true
		if !slices.Equal(reorder.PreviousIDs, previousColumns[phase]) {
			return result, errors.New("the board order changed since the organize snapshot; nothing was applied")
		}
	}

	changedIDs := make(map[int64]bool)
	discarding := make(map[int64]bool)
	type discardAction struct {
		id    int64
		phase string
	}
	var discards []discardAction

	for _, change := range plan.Changes {
		if change.EventID <= 0 {
			return result, errors.New("organize change has an invalid task id")
		}
		if changedIDs[change.EventID] {
			return result, errors.New("organize plan changes the same task more than once")
		}
		changedIDs[change.EventID] = true
		current, ok := visible[change.EventID]
		if !ok || trashed[change.EventID] || parked[change.EventID] {
			return result, fmt.Errorf("task %d is not active on the selected board", change.EventID)
		}
		if err := checkOrganizeBaseline(current, change.UpdatedAt); err != nil {
			return result, err
		}
		if !hasOrganizeFields(change) {
			return result, fmt.Errorf("task %d has no requested change", change.EventID)
		}

		if change.Discard != nil && *change.Discard {
			if hasOrganizeEditFields(change) {
				return result, fmt.Errorf("task %d cannot be edited and discarded in the same change", change.EventID)
			}
			discarding[change.EventID] = true
			discards = append(discards, discardAction{id: change.EventID, phase: current.Phase})
			continue
		}
		if change.Discard != nil {
			return result, fmt.Errorf("task %d has an unsupported discard value", change.EventID)
		}

		apply, err := organizeApplyFunc(change)
		if err != nil {
			return result, err
		}
		if _, err := changeEventTx(ctx, tx, change.EventID, day, now, apply); err != nil {
			return result, err
		}
		result.Changed++
	}

	edges, err := taskEdgesTx(ctx, tx)
	if err != nil {
		return result, err
	}
	for _, edge := range plan.RemoveDependencies {
		if parked[edge.PrerequisiteID] || parked[edge.DependentID] {
			return result, errors.New("organize cannot edit links to a parked idea")
		}
		if edge.PrerequisiteID <= 0 || edge.DependentID <= 0 || edge.PrerequisiteID == edge.DependentID {
			return result, errors.New("organize plan has an invalid dependency")
		}
		if !selectedDayIDs[edge.PrerequisiteID] && !selectedDayIDs[edge.DependentID] {
			return result, errors.New("organize plan removes a dependency outside the selected board")
		}
		key := dependencyKey(edge.PrerequisiteID, edge.DependentID)
		if !edges[key] {
			return result, errors.New("organize plan removes a dependency that does not exist")
		}
		delete(edges, key)
		result.EdgesRemoved++
	}
	for _, edge := range plan.AddDependencies {
		if parked[edge.PrerequisiteID] || parked[edge.DependentID] {
			return result, errors.New("organize cannot edit links to a parked idea")
		}
		if edge.PrerequisiteID <= 0 || edge.DependentID <= 0 {
			return result, errors.New("organize plan has an invalid dependency")
		}
		if edge.PrerequisiteID == edge.DependentID {
			return result, errors.New("a task cannot depend on itself")
		}
		if !selectedDayIDs[edge.PrerequisiteID] && !selectedDayIDs[edge.DependentID] {
			return result, errors.New("organize plan adds a dependency outside the selected board")
		}
		key := dependencyKey(edge.PrerequisiteID, edge.DependentID)
		if edges[key] {
			return result, errors.New("organize plan adds a dependency that already exists")
		}
		if discarding[edge.PrerequisiteID] || discarding[edge.DependentID] || trashed[edge.PrerequisiteID] || trashed[edge.DependentID] {
			return result, errors.New("organize plan cannot link a discarded task")
		}
		for _, id := range []int64{edge.PrerequisiteID, edge.DependentID} {
			if _, err := eventByID(ctx, tx, id); err != nil {
				return result, errors.New("organize plan references a task that no longer exists")
			}
		}
		edges[key] = true
		result.EdgesAdded++
	}
	adjacency := make(map[int64][]int64)
	for key := range edges {
		adjacency[key[0]] = append(adjacency[key[0]], key[1])
	}
	if err := validateFinalDependencyGraph(adjacency); err != nil {
		return result, err
	}

	for _, edge := range plan.RemoveDependencies {
		if _, err := tx.ExecContext(ctx, `
			DELETE FROM task_edges WHERE prerequisite_id = ? AND dependent_id = ?
		`, edge.PrerequisiteID, edge.DependentID); err != nil {
			return result, fmt.Errorf("remove planned dependency: %w", err)
		}
	}
	for _, edge := range plan.AddDependencies {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO task_edges (prerequisite_id, dependent_id, created_at) VALUES (?, ?, ?)
		`, edge.PrerequisiteID, edge.DependentID, now); err != nil {
			return result, fmt.Errorf("save planned dependency: %w", err)
		}
	}

	for _, discard := range discards {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO task_trash (event_id, discarded_at, discarded_day, original_day, original_phase)
			VALUES (?, ?, ?, ?, ?)
		`, discard.id, now, trashStartDay(day, now), day, discard.phase); err != nil {
			return result, fmt.Errorf("discard planned task: %w", err)
		}
		result.Discarded++
	}

	for _, reorder := range plan.Reorders {
		phase, err := validatePhase(reorder.Phase)
		if err != nil {
			return result, fmt.Errorf("organize reorder: %w", err)
		}
		currentIDs, err := orderedColumnIDs(ctx, tx, day, today, phase)
		if err != nil {
			return result, err
		}
		seen := make(map[int64]bool, len(reorder.EventIDs))
		for _, id := range reorder.EventIDs {
			if seen[id] {
				return result, errors.New("an organize reorder contains a duplicate task")
			}
			seen[id] = true
		}
		current := make(map[int64]bool, len(currentIDs))
		for _, id := range currentIDs {
			current[id] = true
		}
		if len(reorder.EventIDs) != len(currentIDs) {
			return result, fmt.Errorf("an organize reorder must list every task in the %s column", phase)
		}
		for id := range seen {
			if !current[id] {
				return result, fmt.Errorf("task %d is not active in the %s column on this board", id, phase)
			}
		}
		for id := range current {
			if !seen[id] {
				return result, fmt.Errorf("an organize reorder is missing task %d from the %s column", id, phase)
			}
		}
		if slices.Equal(currentIDs, reorder.EventIDs) {
			continue
		}
		if err := writeBoardOrder(ctx, tx, day, phase, reorder.EventIDs); err != nil {
			return result, err
		}
		result.Reordered++
	}

	if err := tx.Commit(); err != nil {
		return result, fmt.Errorf("commit organize plan: %w", err)
	}
	return result, nil
}

func boardEventsTx(ctx context.Context, tx *sql.Tx, day, today string) ([]Event, error) {
	rows, err := tx.QueryContext(ctx, "SELECT * FROM ("+boardSelect+`)`, day, today)
	if err != nil {
		return nil, fmt.Errorf("read board for organize: %w", err)
	}
	return collectEvents(rows)
}

func trashedEventIDs(ctx context.Context, queryer dependencyQueryer) (map[int64]bool, error) {
	return queryIDSet(ctx, queryer, "SELECT event_id FROM task_trash")
}

func activeIdeaIDs(ctx context.Context, queryer dependencyQueryer) (map[int64]bool, error) {
	return queryIDSet(ctx, queryer, "SELECT event_id FROM task_ideas WHERE return_day IS NULL")
}

func queryIDSet(ctx context.Context, queryer dependencyQueryer, query string) (map[int64]bool, error) {
	rows, err := queryer.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make(map[int64]bool)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("read task id: %w", err)
		}
		ids[id] = true
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return ids, nil
}

func taskEdgesTx(ctx context.Context, queryer dependencyQueryer) (map[[2]int64]bool, error) {
	rows, err := queryer.QueryContext(ctx, "SELECT prerequisite_id, dependent_id FROM task_edges")
	if err != nil {
		return nil, fmt.Errorf("read task dependencies: %w", err)
	}
	defer rows.Close()
	edges := make(map[[2]int64]bool)
	for rows.Next() {
		var prerequisiteID, dependentID int64
		if err := rows.Scan(&prerequisiteID, &dependentID); err != nil {
			return nil, fmt.Errorf("read task dependency: %w", err)
		}
		edges[dependencyKey(prerequisiteID, dependentID)] = true
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read task dependencies: %w", err)
	}
	return edges, nil
}

func dependencyKey(prerequisiteID, dependentID int64) [2]int64 {
	return [2]int64{prerequisiteID, dependentID}
}

func checkOrganizeBaseline(event Event, value string) error {
	if strings.TrimSpace(value) == "" {
		return fmt.Errorf("task %d is missing its updatedAt baseline", event.ID)
	}
	baseline, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(value))
	if err != nil {
		return fmt.Errorf("task %d has an invalid updatedAt baseline", event.ID)
	}
	if !baseline.Equal(event.UpdatedAt) {
		return fmt.Errorf("task %d changed since the organize snapshot; nothing was applied", event.ID)
	}
	return nil
}

func hasOrganizeFields(change OrganizeChange) bool {
	return change.Discard != nil || hasOrganizeEditFields(change)
}

func hasOrganizeEditFields(change OrganizeChange) bool {
	return change.Title != nil || change.Description != nil || change.Result != nil ||
		change.Deadline != nil || change.Phase != nil
}

func organizeApplyFunc(change OrganizeChange) (func(*Event), error) {
	var title, description, result, deadline, phase *string
	if change.Title != nil {
		trimmed := strings.TrimSpace(*change.Title)
		if trimmed == "" {
			return nil, fmt.Errorf("task %d cannot have an empty title", change.EventID)
		}
		title = &trimmed
	}
	if change.Description != nil {
		value := *change.Description
		description = &value
	}
	if change.Result != nil {
		trimmed := strings.TrimSpace(*change.Result)
		result = &trimmed
	}
	if change.Deadline != nil {
		normalized, err := normalizeDeadline(change.Deadline)
		if err != nil {
			return nil, fmt.Errorf("task %d: %w", change.EventID, err)
		}
		deadline = normalized
	}
	if change.Phase != nil {
		validated, err := validatePhase(*change.Phase)
		if err != nil {
			return nil, fmt.Errorf("task %d: %w", change.EventID, err)
		}
		phase = &validated
	}
	return func(event *Event) {
		if title != nil {
			event.Title = *title
		}
		if description != nil {
			event.Description = *description
		}
		if result != nil {
			event.Result = *result
		}
		if deadline != nil {
			event.Deadline = *deadline
		}
		if phase != nil {
			event.Phase = *phase
		}
	}, nil
}
