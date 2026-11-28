# ptd-cli

Convert project folders into a single text document — one `.txt` with the source tree inlined, ready to paste into an AI assistant's context window.

Walks selected directories and files, respects `.gitignore` (including nested `.gitignore` files) and `.ptdignore`, skips binary files and common build/lock files, and writes everything into one output with `FILE: /path` headers.

## Install

```bash
npm i -D github:GuestGD/ptd-cli
```

Pin a specific version:

```bash
npm i -D github:GuestGD/ptd-cli#v1.1.0
```

## Usage

Run with defaults (`src` -> `src.txt`), or configure via `package.json` / `.ptdrc.json`:

```bash
npx ptd
```

Pass multiple folders/files and specify an output file:

```bash
npx ptd src src-tauri package.json -o context.txt
```

Backwards-compatible 2-argument form:

```bash
npx ptd src src.txt
```

## Configuration

`ptd` looks for `.ptdrc.json` in the current directory, or a `"ptd"` object in `package.json`.

### In `package.json`

```json
{
  "ptd": {
    "include": ["src", "src-tauri", "package.json"],
    "exclude": ["src-tauri/icons"],
    "output": "src.txt"
  }
}
```

### In `.ptdrc.json`

```json
{
  "include": ["src", "android/app/src", "rust"],
  "exclude": ["**/*.generated.*"],
  "output": "context.txt",
  "gitignore": true,
  "extensions": [".glsl"],
  "skipDirs": ["custom-cache"]
}
```

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `include` | `string[]` | `["src"]` | Folders or files to include (relative to CWD). |
| `exclude` | `string[]` | `[]` | Extra gitignore-style patterns to exclude. |
| `output` | `string` | `"src.txt"` | Output document path. |
| `gitignore` | `boolean` | `true` | Respect `.gitignore` files (root and nested). |
| `extensions` | `string[]` | `[]` | Additional file extensions to include. |
| `skipDirs` | `string[]` | `[]` | Additional directory names to skip. |

You can also create a `.ptdignore` file in the project root using standard `.gitignore` syntax. Rules in `.ptdignore` and `exclude` override `.gitignore`.

### CLI Options

| Flag / Arg | Description |
| --- | --- |
| `[paths...]` | Input directories or files (overrides `include`) |
| `-o, --output FILE` | Output file path (overrides `output`) |
| `--no-gitignore` | Ignore `.gitignore` files |
| `-h, --help` | Show help |
| `-v, --version` | Show version |

## Output format

Paths are relative to the project root (CWD):

```
Project Document: my-project
================================================================================

================================================================================
FILE: /src/main.tsx
================================================================================

<contents of src/main.tsx>

================================================================================
FILE: /src-tauri/src/main.rs
================================================================================

<contents of src-tauri/src/main.rs>

================================================================================
END OF DOCUMENT
================================================================================
```

## Included extensions

```
.ts .tsx .js .jsx .mjs .cjs .rs .toml .kt .kts .java .gradle .properties
.swift .m .mm .h .plist .py .cpp .c .cs .go .rb .php .scala .html .css
.scss .sass .less .vue .svelte .astro .json .xml .yaml .yml .md .mdx
.sql .prisma .sh .bash .ps1
```

Plus `Dockerfile`, `Makefile`, `Podfile`, and `Gemfile`. Explicitly included file paths in `include` or CLI args are included regardless of extension (if they are text files).

## Skipped by default

Directories:

```
node_modules  .git  dist  build  target  Pods  DerivedData  .next  out
coverage  __pycache__  .venv  venv  vendor  _legacy
```

Files:

```
package-lock.json  pnpm-lock.yaml  yarn.lock  bun.lockb  Cargo.lock
```

Also skipped: dotfiles, binary files (first 1 KB contains `\0`), `.gitignore` / `.ptdignore` matches, and the output file itself.
