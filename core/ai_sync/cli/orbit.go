package synccli

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"catendar-wails/core/calendar"
)

type GraphExportRequest struct {
	Day      string `json:"day"`
	Revision *int   `json:"revision,omitempty"`
}

type GraphPreviewRequest struct {
	Day  string             `json:"day"`
	View calendar.OrbitView `json:"view"`
}

type GraphApplyRequest struct {
	Day       string `json:"day"`
	PreviewID string `json:"previewId"`
}

func parseGraphExport(args []string, stderr io.Writer) (string, GraphExportRequest, error) {
	flags := flag.NewFlagSet("graph export", flag.ContinueOnError)
	flags.SetOutput(stderr)
	day := flags.String("day", "", "selected board day in YYYY-MM-DD format")
	revision := flags.Int("revision", -1, "optional saved revision, or 0 for the built-in view")
	if err := flags.Parse(args); err != nil {
		return "", GraphExportRequest{}, err
	}
	if *day == "" || *revision < -1 || flags.NArg() != 0 {
		return "", GraphExportRequest{}, errors.New("usage: graph export --day YYYY-MM-DD [--revision N]")
	}
	request := GraphExportRequest{Day: *day}
	if *revision >= 0 {
		request.Revision = revision
	}
	return "graph.export", request, nil
}

func parseGraphPreview(args []string, stdin io.Reader, stderr io.Writer) (string, GraphPreviewRequest, error) {
	flags := flag.NewFlagSet("graph preview", flag.ContinueOnError)
	flags.SetOutput(stderr)
	day := flags.String("day", "", "selected board day in YYYY-MM-DD format")
	input := flags.String("input", "", "view JSON file, or - for stdin")
	if err := flags.Parse(args); err != nil {
		return "", GraphPreviewRequest{}, err
	}
	if *day == "" || *input == "" || flags.NArg() != 0 {
		return "", GraphPreviewRequest{}, errors.New("usage: graph preview --day YYYY-MM-DD --input orbit.json")
	}

	reader := stdin
	if *input != "-" {
		directory := os.Getenv(EnvSessionDir)
		if directory == "" {
			return "", GraphPreviewRequest{}, errors.New("catendar AI Sync session is not available")
		}
		root, err := os.OpenRoot(directory)
		if err != nil {
			return "", GraphPreviewRequest{}, fmt.Errorf("open AI Sync working directory: %w", err)
		}
		defer root.Close()
		name := *input
		if filepath.IsAbs(name) {
			name, err = filepath.Rel(directory, name)
			if err != nil {
				return "", GraphPreviewRequest{}, err
			}
		}
		info, err := root.Stat(name)
		if err != nil {
			return "", GraphPreviewRequest{}, fmt.Errorf("inspect orbit configuration inside the AI Sync working directory: %w", err)
		}
		if !info.Mode().IsRegular() {
			return "", GraphPreviewRequest{}, errors.New("orbit configuration must be a regular file")
		}
		file, err := root.Open(name)
		if err != nil {
			return "", GraphPreviewRequest{}, fmt.Errorf("open orbit configuration: %w", err)
		}
		defer file.Close()
		reader = file
	}
	data, err := io.ReadAll(io.LimitReader(reader, maxRequestSize+1))
	if err != nil {
		return "", GraphPreviewRequest{}, fmt.Errorf("read orbit configuration: %w", err)
	}
	if len(data) > maxRequestSize {
		return "", GraphPreviewRequest{}, errors.New("orbit configuration exceeds the size limit")
	}
	var view calendar.OrbitView
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&view); err != nil {
		return "", GraphPreviewRequest{}, fmt.Errorf("decode orbit configuration: %w", err)
	}
	var trailing json.RawMessage
	if err := decoder.Decode(&trailing); err != io.EOF {
		return "", GraphPreviewRequest{}, errors.New("orbit configuration must contain one JSON object")
	}
	view, err = calendar.NormalizeOrbitView(view)
	if err != nil {
		return "", GraphPreviewRequest{}, err
	}
	return "graph.preview", GraphPreviewRequest{Day: *day, View: view}, nil
}

func parseGraphApply(args []string, stderr io.Writer) (string, GraphApplyRequest, error) {
	flags := flag.NewFlagSet("graph apply", flag.ContinueOnError)
	flags.SetOutput(stderr)
	day := flags.String("day", "", "selected board day in YYYY-MM-DD format")
	id := flags.String("preview-id", "", "ID returned by graph preview")
	if err := flags.Parse(args); err != nil {
		return "", GraphApplyRequest{}, err
	}
	if *day == "" || *id == "" || flags.NArg() != 0 {
		return "", GraphApplyRequest{}, errors.New("usage: graph apply --day YYYY-MM-DD --preview-id ID")
	}
	return "graph.apply", GraphApplyRequest{Day: *day, PreviewID: *id}, nil
}
