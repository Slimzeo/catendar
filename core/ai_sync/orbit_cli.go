package ai_sync

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	synccli "catendar-wails/core/ai_sync/cli"
	"catendar-wails/core/calendar"
)

//go:embed organize-orbit-guide.md
var orbitGuide string

const orbitPreviewAssetsRoot = "frontend/dist/orbit-preview/"

type orbitDraft struct {
	id           string
	path         string
	baseRevision int
	fingerprint  [32]byte
	view         calendar.OrbitView
}

type orbitExportResult struct {
	Day          string   `json:"day"`
	PaletteNames []string `json:"paletteNames"`
	calendar.OrbitViewState
}

type orbitPreviewResult struct {
	PreviewID    string             `json:"previewId"`
	HTMLPath     string             `json:"htmlPath"`
	BaseRevision int                `json:"baseRevision"`
	TaskCount    int                `json:"taskCount"`
	EdgeCount    int                `json:"edgeCount"`
	View         calendar.OrbitView `json:"view"`
}

// SetOrbitPreviewAssets installs the bundled preview renderer at app startup.
func (s *Service) SetOrbitPreviewAssets(assets fs.FS) {
	s.orbitPreviewAssets = assets
}

func (s *Service) handleOrbitCLI(ctx context.Context, state *organizeRunState, request synccli.Request) (any, error) {
	dayMismatch := errors.New("the orbit view must target the selected day of this run")
	switch request.Command {
	case "graph.export":
		var input synccli.GraphExportRequest
		if err := json.Unmarshal(request.Payload, &input); err != nil {
			return nil, errors.New("invalid orbit export request")
		}
		if input.Day != state.day {
			return nil, dayMismatch
		}
		current, err := s.calendar.GetOrbitView(ctx, input.Day, input.Revision)
		if err != nil {
			return nil, err
		}
		return orbitExportResult{Day: input.Day, OrbitViewState: current, PaletteNames: calendar.OrbitPaletteNames()}, nil

	case "graph.preview":
		var input synccli.GraphPreviewRequest
		if err := json.Unmarshal(request.Payload, &input); err != nil {
			return nil, errors.New("invalid orbit preview request")
		}
		if input.Day != state.day {
			return nil, dayMismatch
		}
		return s.previewOrbitView(ctx, state, input.View)

	case "graph.apply":
		var input synccli.GraphApplyRequest
		if err := json.Unmarshal(request.Payload, &input); err != nil {
			return nil, errors.New("invalid orbit apply request")
		}
		if input.Day != state.day {
			return nil, dayMismatch
		}
		draft := state.orbitDraft
		if draft == nil || draft.id != input.PreviewID {
			return nil, errors.New("use the preview ID from the latest graph preview in this run")
		}
		saved, err := s.calendar.SaveOrbitView(ctx, input.Day, draft.baseRevision, draft.fingerprint, draft.view)
		if err != nil {
			return nil, err
		}
		state.orbitDraft = nil
		if saved.Revision != draft.baseRevision {
			state.orbitWrites++
		}
		return saved, nil
	default:
		return nil, errors.New("unknown orbit view command")
	}
}

func (s *Service) previewOrbitView(ctx context.Context, state *organizeRunState, view calendar.OrbitView) (orbitPreviewResult, error) {
	view, err := calendar.NormalizeOrbitView(view)
	if err != nil {
		return orbitPreviewResult{}, err
	}
	scene, current, err := s.calendar.GetOrbitSnapshot(ctx, state.day)
	if err != nil {
		return orbitPreviewResult{}, err
	}
	if err := scene.ValidateView(view); err != nil {
		return orbitPreviewResult{}, err
	}

	html, err := buildOrbitPreview(s.orbitPreviewAssets, scene, view)
	if err != nil {
		return orbitPreviewResult{}, err
	}
	id, err := newRunID()
	if err != nil {
		return orbitPreviewResult{}, err
	}
	path := filepath.Join(state.workDir, "orbit-preview-"+id+".html")
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return orbitPreviewResult{}, fmt.Errorf("create orbit preview: %w", err)
	}
	_, writeErr := file.Write(html)
	if err := errors.Join(writeErr, file.Close()); err != nil {
		os.Remove(path)
		return orbitPreviewResult{}, fmt.Errorf("write orbit preview: %w", err)
	}

	if previous := state.orbitDraft; previous != nil {
		os.Remove(previous.path)
	}
	state.orbitDraft = &orbitDraft{
		id: id, path: path, baseRevision: current.Revision, fingerprint: scene.Fingerprint(), view: view,
	}
	return orbitPreviewResult{
		PreviewID: id, HTMLPath: path, BaseRevision: current.Revision,
		TaskCount: len(scene.Nodes), EdgeCount: len(scene.Edges), View: view,
	}, nil
}

func buildOrbitPreview(assets fs.FS, scene calendar.OrbitScene, view calendar.OrbitView) ([]byte, error) {
	if assets == nil {
		return nil, errors.New("orbit preview renderer is unavailable; build the desktop frontend")
	}
	script, err := fs.ReadFile(assets, orbitPreviewAssetsRoot+"orbit-preview.js")
	if err != nil {
		return nil, fmt.Errorf("read orbit preview renderer: %w", err)
	}
	style, err := fs.ReadFile(assets, orbitPreviewAssetsRoot+"style.css")
	if err != nil {
		return nil, fmt.Errorf("read orbit preview styles: %w", err)
	}
	if bytes.Contains(bytes.ToLower(script), []byte("</script")) || bytes.Contains(bytes.ToLower(style), []byte("</style")) {
		return nil, errors.New("orbit preview assets cannot be embedded")
	}
	payload, err := json.Marshal(struct {
		calendar.OrbitScene
		View calendar.OrbitView `json:"view"`
	}{scene, view})
	if err != nil {
		return nil, err
	}
	var html bytes.Buffer
	html.WriteString(`<!doctype html><html lang="zh-Hans"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<title>Catendar · 任务星图</title><style>`)
	html.Write(style)
	html.WriteString(`</style></head><body><main id="catendar-orbit-preview"></main><script type="application/json" id="orbit-preview-data">`)
	html.Write(payload)
	html.WriteString(`</script><script>`)
	html.Write(script)
	html.WriteString(`</script></body></html>`)
	return html.Bytes(), nil
}

func orbitPromptGuide(command, day string) string {
	return strings.NewReplacer("{{CLI}}", command, "{{DAY}}", day).Replace(orbitGuide)
}
