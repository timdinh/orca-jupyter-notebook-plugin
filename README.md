# Jupyter Notebook Plugin for Orca

An Orca plugin for `.ipynb` Jupyter Notebook files combining:

- **Syntax highlighting & language configuration** (`syntaxes/ipynb.tmLanguage.json`, `syntaxes/ipynb.language-configuration.json`) for raw `.ipynb` JSON in Orca's **Source** view.
- **Custom Notebook editor** (`editor/index.html`, `editor/main.ts`) as the default view for `.ipynb` files (with a toggle beside **Source**), supporting:
  - Cell-based viewing and editing (`code`, `markdown`, `raw`)
  - Python / IPython (`%magic`, `!shell`), Bash, JSON, JS/TS, and SQL syntax highlighting
  - Rendered Markdown cells (headings, lists, task items, tables, fenced code, `attachment:` images, and external links via Orca shell)
  - Jupyter output rendering (`stream` stdout/stderr with ANSI & Colab spinner support, `execute_result` / `display_data` images, SVG, sanitized HTML, JSON, Markdown, and `error` tracebacks)
  - Cell add/delete/reorder/type-switch, search filtering, output collapse/clear, structural undo/redo, and cell-ID-based 3-way merge (`editor/sync.ts`)
- **New File template** (`templates/empty.ipynb`) to create new `.ipynb` files from Orca's tab bar `+` menu or command palette.

## Verify

```sh
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```

## Load in Orca

Because this plugin includes a `sandboxed-ui` custom editor, loading it in Orca requires your explicit approval (`--approve <fingerprint>`):

```sh
orca plugin dev load . --json
```

If Orca returns `approval_required`, review the listed access and run the printed `orca plugin dev load ... --approve <fingerprint>` command. Once loaded, open any `.ipynb` file (or run `orca plugin open local.jupyter-notebook --editor /path/to/file.ipynb`).

## Publish

1. Commit all changes and push to a public GitHub/GitLab repository (Orca derives the publisher from the repository owner).
2. Tag the release (`git tag v0.1.0 && git push --tags`) and add the `orca-plugin` repository topic.
3. Run `orca plugin release-entry . --json` if submitting to a plugin catalog.
