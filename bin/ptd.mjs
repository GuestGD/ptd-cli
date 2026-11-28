#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import ignorePkg from "ignore";

const createIgnore =
  typeof ignorePkg === "function" ? ignorePkg : ignorePkg.default;

const CODE_EXTENSIONS = new Set([
  // TypeScript / JavaScript / React Native
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  // Rust
  ".rs",
  ".toml",
  // Kotlin / Android / iOS
  ".kt",
  ".kts",
  ".java",
  ".gradle",
  ".properties",
  ".swift",
  ".m",
  ".mm",
  ".h",
  ".plist",
  // Other languages
  ".py",
  ".cpp",
  ".c",
  ".cs",
  ".go",
  ".rb",
  ".php",
  ".scala",
  // Web / Templates
  ".html",
  ".css",
  ".scss",
  ".sass",
  ".less",
  ".vue",
  ".svelte",
  ".astro",
  // Data / Docs / DB / Scripts
  ".json",
  ".xml",
  ".yaml",
  ".yml",
  ".md",
  ".mdx",
  ".sql",
  ".prisma",
  ".sh",
  ".bash",
  ".ps1",
]);

const SPECIAL_FILES = new Set([
  "Dockerfile",
  "Makefile",
  "Podfile",
  "Gemfile",
]);

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "target",
  "Pods",
  "DerivedData",
  ".next",
  "out",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  "vendor",
  "_legacy",
]);

const SKIP_FILES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "Cargo.lock",
]);

function toPosix(p) {
  return p.replace(/\\/g, "/");
}

function getPackageVersion() {
  try {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(__dirname, "..", "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    return pkg.version ?? "1.0.0";
  } catch {
    return "1.0.0";
  }
}

function printHelp() {
  console.log(`ptd - Convert project folders into a single text document for AI context.

Usage:
  ptd [paths...] [-o <output>] [options]
  ptd <inputDir> <outputFile>

Options:
  -o, --output <file>   Output file path (default: config.output or "src.txt")
  --no-gitignore        Do not read .gitignore files
  -h, --help            Show this help message
  -v, --version         Show version

Config:
  Reads ".ptdrc.json" or "ptd" field in "package.json" from current directory,
  plus optional ".ptdignore" (gitignore syntax).`);
}

function parseCliArgs(argv) {
  const positionals = [];
  let output = null;
  let noGitignore = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === "-h" || arg === "--help") {
      printHelp();
      process.exit(0);
    }

    if (arg === "-v" || arg === "--version") {
      console.log(getPackageVersion());
      process.exit(0);
    }

    if (arg === "--no-gitignore") {
      noGitignore = true;
      continue;
    }

    if (arg === "-o" || arg === "--output") {
      const next = argv[++i];
      if (!next) {
        console.error(`Missing value for ${arg}`);
        process.exit(1);
      }
      output = next;
      continue;
    }

    if (arg.startsWith("--output=")) {
      output = arg.slice("--output=".length);
      if (!output) {
        console.error("Missing value for --output=");
        process.exit(1);
      }
      continue;
    }

    if (arg.startsWith("-")) {
      console.error(`Unknown option: ${arg}`);
      process.exit(1);
    }

    positionals.push(arg);
  }

  // Backwards compatibility: `ptd <inputDir> <outputFile>` without -o
  let inputs = positionals;
  if (output === null && positionals.length === 2) {
    const second = positionals[1];
    const isExistingDir =
      fs.existsSync(second) && fs.statSync(second).isDirectory();
    if (!isExistingDir) {
      inputs = [positionals[0]];
      output = second;
    }
  }

  return { inputs, output, noGitignore };
}

function loadConfig(cwd) {
  const rcPath = path.join(cwd, ".ptdrc.json");
  if (fs.existsSync(rcPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(rcPath, "utf8"));
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        return raw;
      }
      console.error(".ptdrc.json must contain a JSON object.");
      process.exit(1);
    } catch (err) {
      console.error(`Failed to parse .ptdrc.json: ${err.message}`);
      process.exit(1);
    }
  }

  const pkgPath = path.join(cwd, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      if (pkg?.ptd && typeof pkg.ptd === "object" && !Array.isArray(pkg.ptd)) {
        return pkg.ptd;
      }
    } catch {
      // Ignore malformed package.json if user isn't using it for ptd
    }
  }

  return {};
}

function readIgnoreFileLayer(dir, filename) {
  const filePath = path.join(dir, filename);
  if (!fs.existsSync(filePath)) return null;
  try {
    const content = fs.readFileSync(filePath, "utf8");
    return {
      baseDir: dir,
      ig: createIgnore().add(content),
    };
  } catch {
    return null;
  }
}

function loadAncestorGitignores(cwd, targetDir) {
  const layers = [];
  const rel = path.relative(cwd, targetDir);

  const rootLayer = readIgnoreFileLayer(cwd, ".gitignore");
  if (rootLayer) layers.push(rootLayer);

  if (!rel || rel === "." || rel.startsWith("..") || path.isAbsolute(rel)) {
    return layers;
  }

  const parts = rel.split(path.sep).filter(Boolean);
  let current = cwd;
  // Walk intermediate ancestors; targetDir itself is loaded when entering walkDir
  for (let i = 0; i < parts.length - 1; i++) {
    current = path.join(current, parts[i]);
    const layer = readIgnoreFileLayer(current, ".gitignore");
    if (layer) layers.push(layer);
  }

  return layers;
}

function evaluateLayers(fullPath, isDir, layers, initialIgnored = false) {
  let ignored = initialIgnored;
  for (const layer of layers) {
    const rel = toPosix(path.relative(layer.baseDir, fullPath));
    if (!rel || rel === "." || rel.startsWith("..") || path.isAbsolute(rel)) {
      continue;
    }
    const target = isDir ? `${rel}/` : rel;
    const res = layer.ig.test(target);
    if (res.ignored) ignored = true;
    if (res.unignored) ignored = false;
  }
  return ignored;
}

function isPathIgnored(fullPath, isDir, gitignoreLayers, overrideLayers) {
  const ignoredByGit = evaluateLayers(fullPath, isDir, gitignoreLayers, false);
  return evaluateLayers(fullPath, isDir, overrideLayers, ignoredByGit);
}

function isTextFile(filePath) {
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(1024);
    const bytes = fs.readSync(fd, buf, 0, 1024, 0);
    return !buf.subarray(0, bytes).includes(0);
  } finally {
    fs.closeSync(fd);
  }
}

function isInsideDir(parentDir, childPath) {
  const rel = path.relative(parentDir, childPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function normalizeExtensions(extra) {
  const set = new Set(CODE_EXTENSIONS);
  if (Array.isArray(extra)) {
    for (const ext of extra) {
      if (typeof ext === "string" && ext.trim()) {
        const clean = ext.trim().toLowerCase();
        set.add(clean.startsWith(".") ? clean : `.${clean}`);
      }
    }
  }
  return set;
}

function normalizeSkipDirs(extra) {
  const set = new Set(SKIP_DIRS);
  if (Array.isArray(extra)) {
    for (const dir of extra) {
      if (typeof dir === "string" && dir.trim()) {
        set.add(dir.trim());
      }
    }
  }
  return set;
}

function main() {
  const cwd = process.cwd();
  const cli = parseCliArgs(process.argv.slice(2));
  const config = loadConfig(cwd);

  const configInclude = Array.isArray(config.include)
    ? config.include.filter((x) => typeof x === "string" && x.trim())
    : typeof config.include === "string" && config.include.trim()
      ? [config.include.trim()]
      : [];

  const inputs =
    cli.inputs.length > 0
      ? cli.inputs
      : configInclude.length > 0
        ? configInclude
        : ["src"];

  const outputFile =
    cli.output ??
    (typeof config.output === "string" && config.output.trim()
      ? config.output.trim()
      : "src.txt");

  const useGitignore = cli.noGitignore ? false : config.gitignore !== false;
  const resolvedOutput = path.resolve(cwd, outputFile);

  const allowedExtensions = normalizeExtensions(config.extensions);
  const skipDirs = normalizeSkipDirs(config.skipDirs);

  // Override layers: .ptdignore first, then config.exclude
  const overrideLayers = [];
  const ptdIgnoreLayer = readIgnoreFileLayer(cwd, ".ptdignore");
  if (ptdIgnoreLayer) overrideLayers.push(ptdIgnoreLayer);

  const configExclude = Array.isArray(config.exclude)
    ? config.exclude.filter((x) => typeof x === "string" && x.trim())
    : [];
  if (configExclude.length > 0) {
    overrideLayers.push({
      baseDir: cwd,
      ig: createIgnore().add(configExclude),
    });
  }

  // Validate all input paths upfront
  const resolvedInputs = inputs.map((rawPath) => {
    const absPath = path.resolve(cwd, rawPath);
    if (!fs.existsSync(absPath)) {
      console.error(`Input path not found: ${rawPath}`);
      process.exit(1);
    }
    return absPath;
  });

  fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
  const out = fs.createWriteStream(resolvedOutput, { encoding: "utf8" });

  out.write(`Project Document: ${path.basename(cwd)}\n`);
  out.write(`${"=".repeat(80)}\n\n`);

  const visitedFiles = new Set();
  let fileCount = 0;

  function writeFile(fullPath, baseDir) {
    const resolvedFull = path.resolve(fullPath);
    if (resolvedFull === resolvedOutput) return;
    if (visitedFiles.has(resolvedFull)) return;
    if (!isTextFile(resolvedFull)) return;

    visitedFiles.add(resolvedFull);
    fileCount++;

    const relPath = toPosix(path.relative(baseDir, resolvedFull));
    const content = fs.readFileSync(resolvedFull, "utf8");

    out.write(`\n${"=".repeat(80)}\n`);
    out.write(`FILE: /${relPath}\n`);
    out.write(`${"=".repeat(80)}\n\n`);
    out.write(content);

    if (!content.endsWith("\n")) out.write("\n");
  }

  function walkDir(dir, baseDir, gitignoreLayers) {
    let activeGitignoreLayers = gitignoreLayers;
    if (useGitignore) {
      const localGitignore = readIgnoreFileLayer(dir, ".gitignore");
      if (localGitignore) {
        activeGitignoreLayers = [...gitignoreLayers, localGitignore];
      }
    }

    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || skipDirs.has(entry.name)) continue;
        if (
          isPathIgnored(fullPath, true, activeGitignoreLayers, overrideLayers)
        ) {
          continue;
        }
        walkDir(fullPath, baseDir, activeGitignoreLayers);
        continue;
      }

      if (!entry.isFile()) continue;
      if (entry.name.startsWith(".")) continue;
      if (SKIP_FILES.has(entry.name)) continue;
      if (path.resolve(fullPath) === resolvedOutput) continue;

      const ext = path.extname(entry.name).toLowerCase();
      if (!allowedExtensions.has(ext) && !SPECIAL_FILES.has(entry.name)) {
        continue;
      }

      if (
        isPathIgnored(fullPath, false, activeGitignoreLayers, overrideLayers)
      ) {
        continue;
      }

      writeFile(fullPath, baseDir);
    }
  }

  for (const absPath of resolvedInputs) {
    const stat = fs.statSync(absPath);
    const inProject = isInsideDir(cwd, absPath);

    if (stat.isDirectory()) {
      const baseDir = inProject ? cwd : absPath;
      const initialGitignores =
        useGitignore && inProject
          ? loadAncestorGitignores(cwd, absPath)
          : [];
      walkDir(absPath, baseDir, initialGitignores);
    } else if (stat.isFile()) {
      const baseDir = inProject ? cwd : path.dirname(absPath);
      const initialGitignores =
        useGitignore && inProject
          ? loadAncestorGitignores(cwd, path.dirname(absPath))
          : [];
      if (
        !isPathIgnored(absPath, false, initialGitignores, overrideLayers)
      ) {
        writeFile(absPath, baseDir);
      }
    }
  }

  out.write(`\n${"=".repeat(80)}\n`);
  out.write("END OF DOCUMENT\n");
  out.write(`${"=".repeat(80)}\n`);

  out.end(() => {
    const sizeKb = (fs.statSync(resolvedOutput).size / 1024).toFixed(1);
    console.log(`✅ Done: ${resolvedOutput}`);
    console.log(`📄 Files: ${fileCount} | Size: ${sizeKb} KB`);
  });
}

main();
