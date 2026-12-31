//go:build darwin && cgo

package main

/*
#cgo LDFLAGS: -framework Cocoa
#include <stdlib.h>
int catendarUpdateMenu(const char *state);
int catendarLowPowerMode(void);
*/
import "C"

import (
	"unsafe"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

func (*DesktopMenu) LowPowerMode() bool { return C.catendarLowPowerMode() != 0 }

//export catendarPowerModeChanged
func catendarPowerModeChanged(enabled C.int) {
	runtime.EventsEmit(appCtx, "catendar:power-mode", enabled != 0)
}

// Update returns true only once the commands are installed in the system menu.
func (*DesktopMenu) Update(state string) bool {
	value := C.CString(state)
	defer C.free(unsafe.Pointer(value))
	return C.catendarUpdateMenu(value) != 0
}

//export catendarPerformMenuCommand
func catendarPerformMenuCommand(identifier *C.char) {
	command := C.GoString(identifier)
	go func() {
		runtime.WindowShow(appCtx)
		runtime.EventsEmit(appCtx, "catendar:menu-command", command)
	}()
}
