# CSS

This folder contains the dashboard's modular stylesheets. `main.css` is the entry stylesheet and imports the other files.

- `variables.css` and `themes.css` define shared tokens and theme behavior.
- `controls.css` styles the shared buttons, switches, selects, segmented controls, checkboxes and fields; themes change them only through its variables.
- Layout, widgets, shortcuts, settings, popups, modals, and feature-specific styles are separated by responsibility.
- `responsive.css`, `animations.css`, and `zen-mode.css` handle cross-cutting presentation behavior.

Add new rules to the stylesheet that owns the relevant feature, then ensure it is imported through `main.css`.

## Controls

A new button, switch, select, segmented choice, tick box or text field uses the `ydd-` classes in `controls.css`. Sizes and shapes are modifiers there, such as `--compact`, `--large`, `--pill` and `--icon`. A theme or a wallpaper changes a control by setting the `--control-` variables, not by targeting the classes. A component may set `--control-height`, `--control-radius` or `--control-icon-ink` on its own element.

These keep their own look: the corner buttons, the search bar, the command palette, tabs, tiles and news cards, theme swatches and colour pickers, news chips, shortcut key buttons, the icon picker, the round To-Do completion box, the welcome dialog and the theme recovery notice's colours.
