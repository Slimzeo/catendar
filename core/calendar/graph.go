package calendar

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"sort"
)

const (
	maxGraphPositions  = 2000
	maxGraphCoordinate = 1_000_000
	maxDependencyEdges = 5000
)

// TaskReference is the small task identity used by graph edges so a relation to
// an off-board or discarded task stays visible without inventing a card.
type TaskReference struct {
	ID      int64  `json:"id"`
	Title   string `json:"title"`
	Phase   string `json:"phase"`
	Trashed bool   `json:"trashed"`
	OnBoard bool   `json:"onBoard"`
}

type TaskDependency struct {
	Prerequisite TaskReference `json:"prerequisite"`
	Dependent    TaskReference `json:"dependent"`
}

type TaskPosition struct {
	EventID int64   `json:"eventId"`
	X       float64 `json:"x"`
	Y       float64 `json:"y"`
}

type TaskGraph struct {
	Day          string           `json:"day"`
	Dependencies []TaskDependency `json:"dependencies"`
	Positions    []TaskPosition   `json:"positions"`
	OrbitView    *OrbitViewState  `json:"orbitView,omitempty"`
}

type BoardSnapshot struct {
	Events []Event   `json:"events"`
	Graph  TaskGraph `json:"graph"`
}

type dependencyQueryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

// taskDependencies returns every relation touching a visible card. A relation
// whose other endpoint is done, scheduled elsewhere, or in Trash still belongs
// to the selected card's context, but only visible endpoints are drawn.
func (s *Service) taskDependencies(ctx context.Context, queryer dependencyQueryer, visible map[int64]bool) ([]TaskDependency, error) {
	rows, err := queryer.QueryContext(ctx, `
		SELECT p.id, p.title, p.phase, d.id, d.title, d.phase,
			EXISTS(SELECT 1 FROM task_trash tp WHERE tp.event_id = p.id),
			EXISTS(SELECT 1 FROM task_trash td WHERE td.event_id = d.id)
		FROM task_edges e
		JOIN events p ON p.id = e.prerequisite_id
		JOIN events d ON d.id = e.dependent_id
		ORDER BY p.id, d.id
	`)
	if err != nil {
		return nil, fmt.Errorf("read task dependencies: %w", err)
	}
	defer rows.Close()

	dependencies := make([]TaskDependency, 0)
	for rows.Next() {
		var dependency TaskDependency
		var prerequisiteTrashed, dependentTrashed bool
		if err := rows.Scan(
			&dependency.Prerequisite.ID, &dependency.Prerequisite.Title, &dependency.Prerequisite.Phase,
			&dependency.Dependent.ID, &dependency.Dependent.Title, &dependency.Dependent.Phase,
			&prerequisiteTrashed, &dependentTrashed,
		); err != nil {
			return nil, fmt.Errorf("read task dependency: %w", err)
		}
		if !visible[dependency.Prerequisite.ID] && !visible[dependency.Dependent.ID] {
			continue
		}
		dependency.Prerequisite.Trashed = prerequisiteTrashed
		dependency.Prerequisite.OnBoard = visible[dependency.Prerequisite.ID]
		dependency.Dependent.Trashed = dependentTrashed
		dependency.Dependent.OnBoard = visible[dependency.Dependent.ID]
		dependencies = append(dependencies, dependency)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read task dependencies: %w", err)
	}
	return dependencies, nil
}

func (s *Service) GetTaskGraph(ctx context.Context, day string) (TaskGraph, error) {
	snapshot, err := s.GetBoardSnapshot(ctx, day)
	return snapshot.Graph, err
}

// GetBoardSnapshot reads the ranked rows once. The graph uses exactly the
// same set of visible tasks, even if the CLI edits the day during this read.
func (s *Service) GetBoardSnapshot(ctx context.Context, day string) (BoardSnapshot, error) {
	day, err := normalizeBoardDay(day)
	if err != nil {
		return BoardSnapshot{}, err
	}
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return BoardSnapshot{}, err
	}
	defer tx.Rollback()
	events, err := readRankedBoard(ctx, tx, day, s.now().Format(dateLayout))
	if err != nil {
		return BoardSnapshot{}, err
	}
	visible := make(map[int64]bool, len(events))
	for _, event := range events {
		visible[event.ID] = true
	}
	dependencies, err := s.taskDependencies(ctx, tx, visible)
	if err != nil {
		return BoardSnapshot{}, err
	}
	positions, err := s.visibleGraphPositions(ctx, tx, day, visible)
	if err != nil {
		return BoardSnapshot{}, err
	}
	graph := TaskGraph{Day: day, Dependencies: dependencies, Positions: positions}
	view, err := readOrbitView(ctx, tx, day, nil)
	if err != nil {
		return BoardSnapshot{}, err
	}
	if view.Revision > 0 {
		graph.OrbitView = &view
	}
	return BoardSnapshot{Events: events, Graph: graph}, nil
}

func (s *Service) visibleGraphPositions(ctx context.Context, queryer dependencyQueryer, day string, visible map[int64]bool) ([]TaskPosition, error) {
	rows, err := queryer.QueryContext(ctx, `
		SELECT event_id, x, y FROM graph_positions WHERE day = ? ORDER BY event_id
	`, day)
	if err != nil {
		return nil, fmt.Errorf("read graph positions: %w", err)
	}
	defer rows.Close()
	positions := make([]TaskPosition, 0)
	for rows.Next() {
		var position TaskPosition
		if err := rows.Scan(&position.EventID, &position.X, &position.Y); err != nil {
			return nil, fmt.Errorf("read graph position: %w", err)
		}
		if visible[position.EventID] {
			positions = append(positions, position)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read graph positions: %w", err)
	}
	return positions, nil
}

// SaveGraphPositions persists only positions for cards visible on the requested
// board day. It replaces any older saved position for the same card and day.
func (s *Service) SaveGraphPositions(ctx context.Context, day string, positions []TaskPosition) error {
	day, err := normalizeBoardDay(day)
	if err != nil {
		return err
	}
	if len(positions) > maxGraphPositions {
		return fmt.Errorf("at most %d graph positions can be saved at once", maxGraphPositions)
	}

	today := s.now().Format(dateLayout)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin graph position save: %w", err)
	}
	defer tx.Rollback()

	rows, err := tx.QueryContext(ctx, "SELECT id FROM ("+boardSelect+`)`, day, today)
	if err != nil {
		return fmt.Errorf("read board for graph positions: %w", err)
	}
	visible := make(map[int64]bool)
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return fmt.Errorf("read board for graph positions: %w", err)
		}
		visible[id] = true
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fmt.Errorf("read board for graph positions: %w", err)
	}
	if err := rows.Close(); err != nil {
		return fmt.Errorf("close board for graph positions: %w", err)
	}

	seen := make(map[int64]bool, len(positions))
	now := s.now()
	for _, position := range positions {
		if position.EventID <= 0 {
			return errors.New("graph position event id must be positive")
		}
		if seen[position.EventID] {
			return errors.New("graph positions contain a duplicate task")
		}
		seen[position.EventID] = true
		if !visible[position.EventID] {
			return fmt.Errorf("task %d is not visible on this board", position.EventID)
		}
		if math.IsNaN(position.X) || math.IsNaN(position.Y) || math.IsInf(position.X, 0) || math.IsInf(position.Y, 0) ||
			math.Abs(position.X) > maxGraphCoordinate || math.Abs(position.Y) > maxGraphCoordinate {
			return errors.New("graph position is out of range")
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO graph_positions (event_id, day, x, y, updated_at)
			VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(event_id, day) DO UPDATE SET
				x = excluded.x, y = excluded.y, updated_at = excluded.updated_at
		`, position.EventID, day, position.X, position.Y, now); err != nil {
			return fmt.Errorf("save graph position: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit graph positions: %w", err)
	}
	return nil
}

func (s *Service) AddTaskDependency(ctx context.Context, prerequisiteID, dependentID int64) (TaskDependency, error) {
	if prerequisiteID <= 0 || dependentID <= 0 {
		return TaskDependency{}, errors.New("task ids must be positive")
	}
	if prerequisiteID == dependentID {
		return TaskDependency{}, errors.New("a task cannot depend on itself")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return TaskDependency{}, fmt.Errorf("begin dependency: %w", err)
	}
	defer tx.Rollback()

	prerequisite, err := eventByID(ctx, tx, prerequisiteID)
	if err != nil {
		return TaskDependency{}, errors.New("the prerequisite task no longer exists")
	}
	dependent, err := eventByID(ctx, tx, dependentID)
	if err != nil {
		return TaskDependency{}, errors.New("the dependent task no longer exists")
	}
	for _, id := range []int64{prerequisiteID, dependentID} {
		var trashed bool
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM task_trash WHERE event_id = ?)", id).Scan(&trashed); err != nil {
			return TaskDependency{}, fmt.Errorf("inspect discarded task: %w", err)
		}
		if trashed {
			return TaskDependency{}, errors.New("restore the discarded task before linking it")
		}
	}

	var duplicate bool
	if err := tx.QueryRowContext(ctx, `
		SELECT EXISTS(SELECT 1 FROM task_edges WHERE prerequisite_id = ? AND dependent_id = ?)
	`, prerequisiteID, dependentID).Scan(&duplicate); err != nil {
		return TaskDependency{}, fmt.Errorf("inspect dependency: %w", err)
	}
	if duplicate {
		return TaskDependency{}, errors.New("this dependency already exists")
	}

	adjacency, err := dependencyAdjacency(ctx, tx)
	if err != nil {
		return TaskDependency{}, err
	}
	// The new edge points prerequisite -> dependent. It closes a cycle when a
	// path already leads from the dependent back to the prerequisite.
	if pathExists(adjacency, dependentID, prerequisiteID) {
		return TaskDependency{}, errors.New("this dependency would create a cycle")
	}

	if _, err := tx.ExecContext(ctx, `
		INSERT INTO task_edges (prerequisite_id, dependent_id, created_at) VALUES (?, ?, ?)
	`, prerequisiteID, dependentID, s.now()); err != nil {
		return TaskDependency{}, fmt.Errorf("save dependency: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return TaskDependency{}, fmt.Errorf("commit dependency: %w", err)
	}
	return TaskDependency{
		Prerequisite: TaskReference{ID: prerequisite.ID, Title: prerequisite.Title, Phase: prerequisite.Phase},
		Dependent:    TaskReference{ID: dependent.ID, Title: dependent.Title, Phase: dependent.Phase},
	}, nil
}

func (s *Service) RemoveTaskDependency(ctx context.Context, prerequisiteID, dependentID int64) error {
	if prerequisiteID <= 0 || dependentID <= 0 {
		return errors.New("task ids must be positive")
	}
	result, err := s.db.ExecContext(ctx, `
		DELETE FROM task_edges WHERE prerequisite_id = ? AND dependent_id = ?
	`, prerequisiteID, dependentID)
	if err != nil {
		return fmt.Errorf("remove dependency: %w", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("inspect dependency removal: %w", err)
	}
	if affected == 0 {
		return errors.New("this dependency no longer exists")
	}
	return nil
}

func dependencyAdjacency(ctx context.Context, queryer dependencyQueryer) (map[int64][]int64, error) {
	rows, err := queryer.QueryContext(ctx, "SELECT prerequisite_id, dependent_id FROM task_edges")
	if err != nil {
		return nil, fmt.Errorf("read dependency graph: %w", err)
	}
	defer rows.Close()
	adjacency := make(map[int64][]int64)
	edges := 0
	for rows.Next() {
		var prerequisiteID, dependentID int64
		if err := rows.Scan(&prerequisiteID, &dependentID); err != nil {
			return nil, fmt.Errorf("read dependency graph: %w", err)
		}
		edges++
		if edges > maxDependencyEdges {
			return nil, fmt.Errorf("the dependency graph exceeds %d links", maxDependencyEdges)
		}
		adjacency[prerequisiteID] = append(adjacency[prerequisiteID], dependentID)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read dependency graph: %w", err)
	}
	return adjacency, nil
}

func pathExists(adjacency map[int64][]int64, from, to int64) bool {
	if from == to {
		return true
	}
	stack := []int64{from}
	visited := make(map[int64]bool)
	visited[from] = true
	for len(stack) > 0 {
		next := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		for _, dependent := range adjacency[next] {
			if dependent == to {
				return true
			}
			if !visited[dependent] {
				visited[dependent] = true
				stack = append(stack, dependent)
			}
		}
	}
	return false
}

func validateFinalDependencyGraph(adjacency map[int64][]int64) error {
	nodes := make(map[int64]bool)
	for prerequisite, dependents := range adjacency {
		nodes[prerequisite] = true
		for _, dependent := range dependents {
			nodes[dependent] = true
		}
	}
	state := make(map[int64]int)
	var visit func(int64) error
	visit = func(node int64) error {
		if state[node] == 1 {
			return errors.New("this dependency would create a cycle")
		}
		if state[node] == 2 {
			return nil
		}
		state[node] = 1
		for _, dependent := range adjacency[node] {
			if err := visit(dependent); err != nil {
				return err
			}
		}
		state[node] = 2
		return nil
	}
	ids := make([]int64, 0, len(nodes))
	for id := range nodes {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	for _, id := range ids {
		if err := visit(id); err != nil {
			return err
		}
	}
	return nil
}
