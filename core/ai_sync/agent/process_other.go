//go:build !windows

package agent

import (
	"os/exec"
	"syscall"
)

// Isolate the CLI in its own process group so cancellation also stops any
// helpers it spawned. CommandContext calls Cancel after the process starts.
func configureProcess(command *exec.Cmd) {
	command.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	command.Cancel = func() error {
		if command.Process == nil {
			return nil
		}
		return syscall.Kill(-command.Process.Pid, syscall.SIGKILL)
	}
}
