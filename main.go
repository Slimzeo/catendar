package main

import (
	"context"
	"embed"
	"log"
	"os"
	"path/filepath"
	"sync"

	"catendar-wails/core"
	synccli "catendar-wails/core/ai_sync/cli"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
)

var appCtx context.Context

// DesktopMenu connects the macOS application menu to the active workspace.
type DesktopMenu struct{}

//go:embed all:frontend/dist
var frontendAssets embed.FS

func main() {
	if len(os.Args) > 1 && os.Args[1] == "cli" {
		os.Exit(synccli.Run(context.Background(), os.Args[2:], os.Stdin, os.Stdout, os.Stderr))
	}

	dbPath, err := databasePath()
	if err != nil {
		log.Fatalf("Failed to prepare database directory: %v", err)
	}
	executablePath, err := os.Executable()
	if err != nil {
		log.Fatalf("Failed to locate catendar executable: %v", err)
	}
	backend, err := core.Open(dbPath, core.Options{ExecutablePath: executablePath})
	if err != nil {
		log.Fatalf("Failed to initialize catendar Core: %v", err)
	}
	backend.AISync.SetOrbitPreviewAssets(frontendAssets)
	calendarApp := NewCalendarApp(backend.Calendar)
	aiSyncApp := NewAISyncApp(backend.Email, backend.AISync, backend.Conversations)
	var shutdownOnce sync.Once
	shutdown := func() {
		shutdownOnce.Do(func() {
			stopSystray()
			if err := backend.Close(); err != nil {
				log.Printf("[catendar] Shutdown error: %v", err)
			}
		})
	}
	defer shutdown()

	startSystray()
	log.Println("[catendar] Core initialized")

	err = wails.Run(&options.App{
		Title:             "catendar",
		Width:             1000,
		Height:            700,
		MinWidth:          360,
		MinHeight:         280,
		AssetServer:       &assetserver.Options{Assets: frontendAssets},
		Mac: &mac.Options{
			TitleBar: mac.TitleBarHiddenInset(),
		},
		HideWindowOnClose: hideWindowOnClose(),
		OnStartup: func(ctx context.Context) {
			appCtx = ctx
			aiSyncApp.startup(ctx)
		},
		OnDomReady: func(ctx context.Context) {
			log.Println("[catendar] App ready")
		},
		OnShutdown: func(ctx context.Context) {
			shutdown()
		},
		Bind: []interface{}{
			calendarApp,
			aiSyncApp,
			&DesktopMenu{},
		},
	})
	if err != nil {
		log.Fatal(err)
	}
}

func databasePath() (string, error) {
	configDir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	appDir, err := core.PrepareDataDirectory(configDir)
	if err != nil {
		return "", err
	}
	return filepath.Join(appDir, "calendar.db"), nil
}
