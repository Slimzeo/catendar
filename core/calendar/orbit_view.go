package calendar

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"
)

type OrbitView struct {
	Version int          `json:"version"`
	Palette OrbitPalette `json:"palette"`
	Layout  OrbitLayout  `json:"layout"`
	Motion  OrbitMotion  `json:"motion"`
}

type OrbitPalette struct {
	Mode       string `json:"mode"`
	Name       string `json:"name,omitempty"`
	Background string `json:"background,omitempty"`
	Accent     string `json:"accent,omitempty"`
}

type OrbitLayout struct {
	Spacing    string           `json:"spacing"`
	Groups     []OrbitGroup     `json:"groups,omitempty"`
	Placements []OrbitPlacement `json:"placements,omitempty"`
}

type OrbitGroup struct {
	TaskIDs []int64 `json:"taskIds"`
	Sector  string  `json:"sector"`
}

type OrbitPlacement struct {
	TaskID         int64    `json:"taskId"`
	AngleDeg       *float64 `json:"angleDeg,omitempty"`
	InclinationDeg *float64 `json:"inclinationDeg,omitempty"`
}

type OrbitMotion struct {
	RevolutionSec *float64 `json:"revolutionSec,omitempty"`
	AutoOrbit     *bool    `json:"autoOrbit"`
	ArcDeg        *float64 `json:"arcDeg"`
	PeriodSec     *float64 `json:"periodSec"`
}

type OrbitViewState struct {
	Revision int       `json:"revision"`
	View     OrbitView `json:"view"`
}

type OrbitNode struct {
	ID          int64  `json:"id"`
	Title       string `json:"title"`
	Color       string `json:"color,omitempty"`
	Description string `json:"description,omitempty"`
	Result      string `json:"result,omitempty"`
	Phase       string `json:"phase"`
	Priority    int    `json:"priority"`
	Blocked     int    `json:"blocked"`
}

type OrbitScene struct {
	Day   string         `json:"day"`
	Nodes []OrbitNode    `json:"nodes"`
	Edges []OrganizeEdge `json:"edges"`
}

func OrbitPaletteNames() []string {
	return []string{"slate", "copper", "forest", "plum", "graphite", "ocean"}
}

var orbitHexColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func defaultOrbitView() OrbitView {
	autoOrbit, arc, period := true, 10.0, 36.0
	return OrbitView{
		Version: 1,
		Palette: OrbitPalette{Mode: "daily"},
		Layout:  OrbitLayout{Spacing: "balanced"},
		Motion:  OrbitMotion{AutoOrbit: &autoOrbit, ArcDeg: &arc, PeriodSec: &period},
	}
}

// NormalizeOrbitView defines the versioned configuration accepted by the CLI.
// Task references are checked against a specific board snapshot separately.
func NormalizeOrbitView(view OrbitView) (OrbitView, error) {
	defaults := defaultOrbitView()
	if view.Version != defaults.Version {
		return OrbitView{}, errors.New("orbit view version must be 1")
	}
	if view.Palette.Mode == "" {
		view.Palette.Mode = defaults.Palette.Mode
	}
	palette := &view.Palette
	switch palette.Mode {
	case "daily":
		if palette.Name != "" || palette.Background != "" || palette.Accent != "" {
			return OrbitView{}, errors.New("daily palette only accepts mode")
		}
	case "fixed":
		if !slices.Contains(OrbitPaletteNames(), palette.Name) || palette.Background != "" || palette.Accent != "" {
			return OrbitView{}, errors.New("fixed palette needs one of these names: " + strings.Join(OrbitPaletteNames(), ", "))
		}
	case "custom":
		if palette.Name != "" || !orbitHexColor.MatchString(palette.Background) || !orbitHexColor.MatchString(palette.Accent) {
			return OrbitView{}, errors.New("custom palette needs background and accent as six-digit hex colors")
		}
		palette.Background = strings.ToLower(palette.Background)
		palette.Accent = strings.ToLower(palette.Accent)
	default:
		return OrbitView{}, errors.New("palette mode must be daily, fixed or custom")
	}

	if view.Layout.Spacing == "" {
		view.Layout.Spacing = defaults.Layout.Spacing
	}
	switch view.Layout.Spacing {
	case "compact", "balanced", "roomy":
	default:
		return OrbitView{}, errors.New("layout spacing must be compact, balanced or roomy")
	}

	grouped := make(map[int64]bool)
	for _, group := range view.Layout.Groups {
		switch group.Sector {
		case "right", "left", "top", "bottom":
		default:
			return OrbitView{}, errors.New("a layout group sector must be right, left, top or bottom")
		}
		if len(group.TaskIDs) == 0 {
			return OrbitView{}, errors.New("a layout group needs at least one task ID")
		}
		for _, id := range group.TaskIDs {
			if id < 1 || grouped[id] {
				return OrbitView{}, fmt.Errorf("task %d must appear at most once in the layout groups", id)
			}
			grouped[id] = true
		}
	}
	placed := make(map[int64]bool)
	for _, placement := range view.Layout.Placements {
		if placement.TaskID < 1 || placed[placement.TaskID] {
			return OrbitView{}, fmt.Errorf("task %d must appear at most once in the placements", placement.TaskID)
		}
		placed[placement.TaskID] = true
		if placement.AngleDeg == nil || !orbitNumberInRange(*placement.AngleDeg, -360, 360) {
			return OrbitView{}, fmt.Errorf("task %d angleDeg must be within -360 to 360", placement.TaskID)
		}
		if placement.InclinationDeg != nil && !orbitNumberInRange(*placement.InclinationDeg, -30, 30) {
			return OrbitView{}, fmt.Errorf("task %d inclinationDeg must be within -30 to 30", placement.TaskID)
		}
	}

	if view.Motion.AutoOrbit == nil {
		view.Motion.AutoOrbit = defaults.Motion.AutoOrbit
	}
	if view.Motion.ArcDeg == nil {
		view.Motion.ArcDeg = defaults.Motion.ArcDeg
	}
	if view.Motion.PeriodSec == nil {
		view.Motion.PeriodSec = defaults.Motion.PeriodSec
	}
	if !orbitNumberInRange(*view.Motion.ArcDeg, 0, 30) || !orbitNumberInRange(*view.Motion.PeriodSec, 12, 180) {
		return OrbitView{}, errors.New("orbit motion needs arcDeg within 0 to 30 and periodSec within 12 to 180")
	}
	if sec := view.Motion.RevolutionSec; sec != nil && !orbitNumberInRange(*sec, 12, 1200) {
		return OrbitView{}, errors.New("orbit motion needs revolutionSec within 12 to 1200")
	}
	return view, nil
}

func orbitNumberInRange(value, low, high float64) bool {
	return !math.IsNaN(value) && value >= low && value <= high
}

func (scene OrbitScene) ValidateView(view OrbitView) error {
	visible := make(map[int64]bool, len(scene.Nodes))
	for _, node := range scene.Nodes {
		visible[node.ID] = true
	}
	for _, group := range view.Layout.Groups {
		for _, id := range group.TaskIDs {
			if !visible[id] {
				return fmt.Errorf("group task %d is not on the selected board", id)
			}
		}
	}
	for _, placement := range view.Layout.Placements {
		if !visible[placement.TaskID] {
			return fmt.Errorf("placement task %d is not on the selected board", placement.TaskID)
		}
	}
	return nil
}

func (scene OrbitScene) Fingerprint() [32]byte {
	encoded, _ := json.Marshal(scene) // The scene contains only JSON-supported fields.
	return sha256.Sum256(encoded)
}

type orbitViewQueryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

// A nil revision reads the current view. Revision 0 is the built-in default.
func readOrbitView(ctx context.Context, queryer orbitViewQueryer, day string, revision *int) (OrbitViewState, error) {
	state := OrbitViewState{View: defaultOrbitView()}
	if revision != nil && *revision == 0 {
		return state, nil
	}
	var row *sql.Row
	if revision == nil {
		row = queryer.QueryRowContext(ctx, `
			SELECT revision, view_json FROM graph_orbit_views WHERE day = ?
			ORDER BY revision DESC LIMIT 1`, day)
	} else {
		row = queryer.QueryRowContext(ctx, `
			SELECT revision, view_json FROM graph_orbit_views WHERE day = ? AND revision = ?`, day, *revision)
	}
	var encoded []byte
	if err := row.Scan(&state.Revision, &encoded); err != nil {
		if errors.Is(err, sql.ErrNoRows) && revision == nil {
			return state, nil
		}
		if errors.Is(err, sql.ErrNoRows) {
			return OrbitViewState{}, fmt.Errorf("orbit view revision %d does not exist for %s", *revision, day)
		}
		return OrbitViewState{}, fmt.Errorf("read orbit view: %w", err)
	}
	if err := json.Unmarshal(encoded, &state.View); err != nil {
		return OrbitViewState{}, fmt.Errorf("decode saved orbit view: %w", err)
	}
	return state, nil
}

func (s *Service) GetOrbitView(ctx context.Context, day string, revision *int) (OrbitViewState, error) {
	day, err := normalizeBoardDay(day)
	if err != nil {
		return OrbitViewState{}, err
	}
	return readOrbitView(ctx, s.db, day, revision)
}

func (s *Service) readOrbitScene(ctx context.Context, tx *sql.Tx, day string) (OrbitScene, error) {
	events, err := readRankedBoard(ctx, tx, day, s.now().Format(dateLayout))
	if err != nil {
		return OrbitScene{}, err
	}
	visible := make(map[int64]bool, len(events))
	for _, event := range events {
		visible[event.ID] = true
	}
	dependencies, err := s.taskDependencies(ctx, tx, visible)
	if err != nil {
		return OrbitScene{}, err
	}
	scene := OrbitScene{Day: day, Nodes: make([]OrbitNode, 0, len(events)), Edges: []OrganizeEdge{}}
	blockers := make(map[int64]int)
	for _, dependency := range dependencies {
		before, after := dependency.Prerequisite, dependency.Dependent
		if before.OnBoard && after.OnBoard {
			scene.Edges = append(scene.Edges, OrganizeEdge{PrerequisiteID: before.ID, DependentID: after.ID})
		}
		if before.Trashed || before.Phase != "done" {
			blockers[after.ID]++
		}
	}

	ranks := make(map[string]int)
	for _, event := range events {
		ranks[event.Phase]++
		scene.Nodes = append(scene.Nodes, OrbitNode{
			ID: event.ID, Title: event.Title, Color: event.Color, Description: event.Description, Result: event.Result,
			Phase: event.Phase, Priority: ranks[event.Phase], Blocked: blockers[event.ID],
		})
	}
	return scene, nil
}

func (s *Service) GetOrbitSnapshot(ctx context.Context, day string) (OrbitScene, OrbitViewState, error) {
	day, err := normalizeBoardDay(day)
	if err != nil {
		return OrbitScene{}, OrbitViewState{}, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return OrbitScene{}, OrbitViewState{}, err
	}
	defer tx.Rollback()

	scene, err := s.readOrbitScene(ctx, tx, day)
	if err != nil {
		return OrbitScene{}, OrbitViewState{}, err
	}
	state, err := readOrbitView(ctx, tx, day, nil)
	return scene, state, err
}

// SaveOrbitView appends a version after checking the exact board and view
// seen by the preview. Changes to the board remain the task editor's concern.
func (s *Service) SaveOrbitView(ctx context.Context, day string, revision int, fingerprint [32]byte, view OrbitView) (OrbitViewState, error) {
	day, err := normalizeBoardDay(day)
	if err != nil {
		return OrbitViewState{}, err
	}
	view, err = NormalizeOrbitView(view)
	if err != nil {
		return OrbitViewState{}, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return OrbitViewState{}, err
	}
	defer tx.Rollback()

	current, err := readOrbitView(ctx, tx, day, nil)
	if err != nil {
		return OrbitViewState{}, err
	}
	scene, err := s.readOrbitScene(ctx, tx, day)
	if err != nil {
		return OrbitViewState{}, err
	}
	if current.Revision != revision || scene.Fingerprint() != fingerprint {
		return OrbitViewState{}, errors.New("the board or orbit view changed after preview; preview again")
	}
	if err := scene.ValidateView(view); err != nil {
		return OrbitViewState{}, err
	}
	encoded, err := json.Marshal(view)
	if err != nil {
		return OrbitViewState{}, err
	}
	previous, err := json.Marshal(current.View)
	if err != nil {
		return OrbitViewState{}, err
	}
	if bytes.Equal(encoded, previous) {
		return current, nil
	}
	next := OrbitViewState{Revision: current.Revision + 1, View: view}
	if _, err := tx.ExecContext(ctx, "INSERT INTO graph_orbit_views (day, revision, view_json) VALUES (?, ?, ?)",
		day, next.Revision, encoded); err != nil {
		return OrbitViewState{}, fmt.Errorf("save orbit view: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return OrbitViewState{}, fmt.Errorf("commit orbit view: %w", err)
	}
	return next, nil
}
