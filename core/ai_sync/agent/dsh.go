package agent

type dshAdapter struct{}

func (dshAdapter) Provider() Provider {
	return ProviderDsh
}

func (dshAdapter) BinaryName() string {
	return "dsh"
}

// dsh runs one headless turn with the user's own runtime profile. The profile,
// not catendar, owns credentials and model selection.
func (dshAdapter) Build(request RunRequest) Invocation {
	return Invocation{
		Path: request.BinaryPath,
		Args: []string{
			"headless",
			"--json",
			"--permission-mode", "workspace-write",
			"--approval-policy", "never",
			"-",
		},
		Stdin: request.Prompt,
	}
}
