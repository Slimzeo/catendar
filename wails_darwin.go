//go:build darwin && cgo

package main

/*
#cgo LDFLAGS: -framework UniformTypeIdentifiers

// Wails uses UTType for file filters on macOS 11 and newer.
*/
import "C"
