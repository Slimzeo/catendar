//go:build !darwin || !cgo

package main

func (*DesktopMenu) Update(string) bool { return false }
