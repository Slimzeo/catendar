export type WorkspaceDrop = 'idea' | 'trash'

export function workspaceDropTarget(hit: Element | null): WorkspaceDrop | null {
  const target = hit?.closest<HTMLElement>('[data-workspace-drop]')?.dataset.workspaceDrop
  return target === 'idea' || target === 'trash' ? target : null
}
