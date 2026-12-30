package ai_sync

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	synccli "catendar-wails/core/ai_sync/cli"
	"catendar-wails/core/calendar"
)

func TestOrbitCLIReadPreviewApplyAndRejectStaleDraft(t *testing.T) {
	service, cal := newOrganizeTestService(t, "exit 0")
	ctx := context.Background()
	day := time.Now().Format("2006-01-02")
	pre := createOrganizeTask(t, cal, "Local stack evaluation", "Validate the local stack")
	dependent := createOrganizeTask(t, cal, "Package desktop", "</script><script>unsafe demo text</script>")
	readme := createOrganizeTask(t, cal, "Verify README installation", "Test the installation guide")
	if _, err := cal.AddTaskDependency(ctx, pre.ID, dependent.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := cal.AddTaskDependency(ctx, dependent.ID, readme.ID); err != nil {
		t.Fatal(err)
	}
	beforeTasks, err := cal.GetBoardEvents(ctx, day)
	if err != nil {
		t.Fatal(err)
	}
	service.SetOrbitPreviewAssets(fstest.MapFS{
		orbitPreviewAssetsRoot + "orbit-preview.js": {Data: []byte("globalThis.orbitRendererReady = true;")},
		orbitPreviewAssetsRoot + "style.css":        {Data: []byte(".priority-orbit { color: white; }")},
	})

	session, err := newLocalSession(service.executablePath)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	for _, item := range session.Environment() {
		key, value, _ := strings.Cut(item, "=")
		t.Setenv(key, value)
	}
	serveCtx, stop := context.WithCancel(ctx)
	done := make(chan error, 1)
	state := &organizeRunState{day: day, workDir: session.WorkDir()}
	go func() {
		done <- session.Serve(serveCtx, func(ctx context.Context, req synccli.Request) (any, error) {
			return service.handleOrganizeCLIRequest(ctx, state, req)
		})
	}()
	defer func() { stop(); <-done }()

	run := func(input string, arguments ...string) (synccli.Response, int, string) {
		t.Helper()
		commandCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		var stdout, stderr bytes.Buffer
		code := synccli.Run(commandCtx, arguments, strings.NewReader(input), &stdout, &stderr)
		var response synccli.Response
		if stdout.Len() > 0 {
			if err := json.Unmarshal(stdout.Bytes(), &response); err != nil {
				t.Fatalf("decode CLI stdout: %v", err)
			}
		}
		return response, code, stderr.String()
	}
	call := func(input string, arguments ...string) json.RawMessage {
		t.Helper()
		response, code, message := run(input, arguments...)
		if code != 0 || !response.OK {
			t.Fatalf("%v failed (%d): %s %s", arguments, code, response.Error, message)
		}
		return response.Data
	}

	var exported orbitExportResult
	if err := json.Unmarshal(call("", "graph", "export", "--day", day), &exported); err != nil {
		t.Fatal(err)
	}
	if exported.Revision != 0 || exported.View.Palette.Mode != "daily" || len(exported.PaletteNames) < 4 {
		t.Fatalf("unexpected initial export: %#v", exported)
	}

	viewJSON := fmt.Sprintf(`{"version":1,"palette":{"mode":"fixed","name":"slate"},"layout":{"spacing":"roomy","groups":[{"taskIds":[%d,%d,%d],"sector":"right"}]}}`, pre.ID, dependent.ID, readme.ID)
	configFile := "orbit.json"
	if err := os.WriteFile(filepath.Join(session.WorkDir(), configFile), []byte(viewJSON), 0o600); err != nil {
		t.Fatal(err)
	}
	var preview orbitPreviewResult
	if err := json.Unmarshal(call("", "graph", "preview", "--day", day, "--input", configFile), &preview); err != nil {
		t.Fatal(err)
	}
	if preview.TaskCount != 3 || preview.EdgeCount != 2 || preview.BaseRevision != 0 || preview.PreviewID == "" {
		t.Fatalf("unexpected preview: %#v", preview)
	}
	html, err := os.ReadFile(preview.HTMLPath)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{"orbitRendererReady", "Content-Security-Policy", "Package desktop", "prerequisiteId", `"spacing":"roomy"`} {
		if !bytes.Contains(html, []byte(expected)) {
			t.Fatalf("preview omitted %q", expected)
		}
	}
	if bytes.Contains(html, []byte(dependent.Description)) {
		t.Fatal("the preview included unescaped task text")
	}
	before, err := cal.GetTaskGraph(ctx, day)
	if err != nil || before.OrbitView != nil {
		t.Fatalf("preview changed the saved graph: %#v, %v", before.OrbitView, err)
	}

	var saved calendar.OrbitViewState
	if err := json.Unmarshal(call("", "graph", "apply", "--day", day, "--preview-id", preview.PreviewID), &saved); err != nil {
		t.Fatal(err)
	}
	if saved.Revision != 1 || saved.View.Layout.Spacing != "roomy" || saved.View.Palette.Name != "slate" {
		t.Fatalf("unexpected saved view: %#v", saved)
	}
	graph, err := cal.GetTaskGraph(ctx, day)
	if err != nil || graph.OrbitView == nil || graph.OrbitView.Revision != saved.Revision || len(graph.Dependencies) != 2 {
		t.Fatalf("Graph did not read the committed revision: %#v, %v", graph, err)
	}
	tasks, err := cal.GetBoardEvents(ctx, day)
	if err != nil || !reflect.DeepEqual(tasks, beforeTasks) {
		t.Fatalf("view changed task data: %#v, %v", tasks, err)
	}

	if err := json.Unmarshal(call(`{"version":1}`, "graph", "preview", "--day", day, "--input", "-"), &preview); err != nil {
		t.Fatal(err)
	}
	createOrganizeTask(t, cal, "Added after preview", "")
	response, code, _ := run("", "graph", "apply", "--day", day, "--preview-id", preview.PreviewID)
	if code == 0 || !strings.Contains(response.Error, "changed after preview") {
		t.Fatalf("stale commit response: %#v", response)
	}

	older := call("", "graph", "export", "--day", day, "--revision", "0")
	if err := json.Unmarshal(older, &exported); err != nil || exported.Revision != 0 || exported.View.Palette.Mode != "daily" {
		t.Fatalf("could not export built-in revision: %s, %v", older, err)
	}

	_, code, message := run(`{"version":1,"edges":[]}`, "graph", "preview", "--day", day, "--input", "-")
	if code != 2 || !strings.Contains(message, "unknown field") {
		t.Fatalf("unexpected schema validation: %d %s", code, message)
	}
	response, code, _ = run(`{"version":1,"layout":{"groups":[{"taskIds":[999],"sector":"right"}]}}`,
		"graph", "preview", "--day", day, "--input", "-")
	if code == 0 || !strings.Contains(response.Error, "not on the selected board") {
		t.Fatalf("unexpected task validation: %#v", response)
	}
}
