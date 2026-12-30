//go:build darwin && cgo

package main

/*
#cgo LDFLAGS: -framework Cocoa
#include <stdlib.h>
int catendarUpdateMenu(const char *state);
*/
import "C"

import (
	"unsafe"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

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
