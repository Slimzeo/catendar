## Configure the task star map

Use these commands when the user asks to arrange the canvas, choose colors, adjust the orbit, or DIY the star map. Use the task plan for requested changes to task content, priority or prerequisites. For a request covering both, apply the requested task changes first, then refresh the task snapshot before composing the view.

```sh
{{CLI}} cli tasks snapshot --day {{DAY}}
{{CLI}} cli graph export --day {{DAY}}
{{CLI}} cli graph preview --day {{DAY}} --input orbit.json
{{CLI}} cli graph apply --day {{DAY}} --preview-id ID
```

1. Read task IDs and existing prerequisites from the selected-day snapshot. Read the current configuration from `data.view` in the export response. Use `data.paletteNames` for fixed theme names. Keep existing choices the user did not ask to change.
2. Edit a complete JSON configuration in the session directory, or pass it on stdin with `--input -`. The configuration describes the view. Task titles, descriptions, ranks, and prerequisites come from the selected board.
3. Preview the configuration. A successful response includes `data.previewId`, `data.htmlPath`, and the normalized configuration. The HTML is an offline interactive preview using Catendar's renderer. If you have a local browser, look at the layout and select the key task to follow the moving light from prerequisite to dependent and inspect the selected chain in the side panel. If you only have CLI access, check the returned configuration and report validation without claiming visual inspection. The preview file is available during this run.
4. When the user asks to apply the changes, use the latest preview ID. For a request to explore or preview, stop after the preview. If a task or the saved view changed in the meantime, export again and make a new preview. A saved view increments its revision. Export an earlier version with `graph export --day {{DAY}} --revision N` and preview/apply that config to restore it. Revision 0 is the built-in view.

### Version 1 configuration

The IDs in this example are illustrative. Replace them with IDs from the snapshot.

```json
{
  "version": 1,
  "palette": { "mode": "daily" },
  "layout": {
    "spacing": "roomy",
    "groups": [{ "taskIds": [10, 4, 3], "sector": "right" }],
    "placements": [{ "taskId": 7, "angleDeg": 140, "inclinationDeg": 6 }]
  },
  "motion": { "autoOrbit": true, "revolutionSec": 180 }
}
```

- **Palette.** `daily` chooses a balanced palette for the board date. Use `{"mode":"fixed","name":"slate"}` to hold a named theme or `{"mode":"custom","background":"#121922","accent":"#9fc4dd"}` to specify two colors. Use one palette mode at a time.
- **Composition.** `spacing` is `compact`, `balanced`, or `roomy`. Place a meaningful dependency chain in one group when the user asks to move it. `sector` is `right`, `left`, `top`, or `bottom` in the initial desktop view. Each task can appear in one group. Keep the group small enough to read. In crowded views, the renderer can spread unplaced stars to reduce overlap while preserving priority distances, groups and individual placements. Inspect the preview to check the resulting arrangement.
- **Individual placement.** Use `placements` for deliberate adjustments instead of pinning every star. `angleDeg` is within −360 and 360, with 0 on the right and 90 towards the top in the initial desktop view. Optional `inclinationDeg` is within −30 and 30. A placement overrides the angular hint from a group. Each task orbits the center of its own Todo, Progress or Done lane. A larger planet on an inner orbit has higher priority within that lane. A planet uses the task color from the board.
- **Motion.** `autoOrbit` is the default for the view. Use `revolutionSec` for the duration of one Progress revolution in seconds (12–1200). The default is 180 seconds, with Todo taking 210 and Done 240. The local menu can toggle revolution and surface rotation independently. Selecting a planet pauses both and highlights its upstream and downstream paths. Older version 1 files can still use `periodSec` as a relative speed, with 36 corresponding to the default pace.

For the instruction “把桌面发布链放右边，留白大一点”, identify that chain from the real prerequisite edges, set one right-side group and `spacing: "roomy"`, then preview. The moving light follows the saved dependencies from prerequisite to dependent. The groups change where stars sit. Keep small default labels and make the selected chain the focus.
