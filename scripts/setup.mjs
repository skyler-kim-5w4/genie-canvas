#!/usr/bin/env node
/**
 * Genie Canvas interactive setup wizard.
 * Runs with plain Node.js 20+ — no npm install needed first.
 *
 *   node scripts/setup.mjs
 *   (or: pnpm run setup)
 */

import * as readline from "node:readline/promises";
import { stdin as input, stdout as output, exit } from "node:process";
import { execSync, spawn } from "node:child_process";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// ANSI helpers
// ---------------------------------------------------------------------------

const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  cyan: "\x1b[36m",
  red: "\x1b[31m",
  white: "\x1b[37m",
  bgBlue: "\x1b[44m",
  magenta: "\x1b[35m",
};

const b = (s) => `${C.bold}${s}${C.reset}`;
const dim = (s) => `${C.dim}${s}${C.reset}`;
const green = (s) => `${C.green}${s}${C.reset}`;
const yellow = (s) => `${C.yellow}${s}${C.reset}`;
const red = (s) => `${C.red}${s}${C.reset}`;
const cyan = (s) => `${C.cyan}${s}${C.reset}`;
const blue = (s) => `${C.blue}${s}${C.reset}`;

function box(lines, color = C.blue) {
  const width = Math.max(...lines.map((l) => stripAnsi(l).length)) + 4;
  const dashes = "─".repeat(width);
  const top = `${color}╭${dashes}╮${C.reset}`;
  const bot = `${color}╰${dashes}╯${C.reset}`;
  const inner = lines.map((l) => {
    const pad = width - stripAnsi(l).length - 2;
    return `${color}│${C.reset} ${l}${" ".repeat(Math.max(0, pad))} ${color}│${C.reset}`;
  });
  return [top, ...inner, bot].join("\n");
}

function stripAnsi(s) {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

function print(s = "") { output.write(s + "\n"); }
function printRaw(s = "") { output.write(s); }

// ---------------------------------------------------------------------------
// Masked password input
// ---------------------------------------------------------------------------

function askSecret(rl, prompt) {
  // Non-TTY (piped input, CI) — fall back to plain readline (no masking).
  if (!input.isTTY) {
    return rl.question(prompt).then((a) => a.trim());
  }
  return new Promise((resolve) => {
    let value = "";
    printRaw(prompt);
    const onData = (char) => {
      char = char.toString();
      if (char === "\r" || char === "\n") {
        input.setRawMode(false);
        input.removeListener("data", onData);
        print("");
        resolve(value);
      } else if (char === "\x7f" || char === "\b") {
        if (value.length > 0) {
          value = value.slice(0, -1);
          printRaw("\b \b");
        }
      } else if (char === "\x03") {
        print("\nAborted.");
        exit(1);
      } else {
        value += char;
        printRaw("*");
      }
    };
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}

// ---------------------------------------------------------------------------
// Prerequisite checks
// ---------------------------------------------------------------------------

function checkNode() {
  const v = process.versions.node.split(".").map(Number);
  if (v[0] < 20) {
    print(red(`✗ Node.js ${process.versions.node} is too old. Need ≥ 20.`));
    print(dim("  Download: https://nodejs.org"));
    exit(1);
  }
  return process.versions.node;
}

function checkPnpm() {
  try {
    const v = execSync("pnpm --version", { stdio: "pipe" }).toString().trim();
    return v;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Provider catalogue
// ---------------------------------------------------------------------------

const PROVIDERS = [
  {
    id: "openai",
    label: "OpenAI  " + dim("(gpt-4o — most popular)"),
    baseURL: "https://api.openai.com/v1",
    model: "gpt-4o",
    flavor: "openai",
    needsKey: true,
    keyHint: "sk-…  (platform.openai.com/api-keys)",
  },
  {
    id: "zai",
    label: "Z.ai / GLM-5.2  " + dim("(built & tested with this)"),
    baseURL: "https://api.z.ai/api/paas/v4",
    model: "glm-5.2",
    flavor: "openai",
    needsKey: true,
    keyHint: "Z.ai API key  (z.ai → API keys)",
  },
  {
    id: "openrouter",
    label: "OpenRouter  " + dim("(200+ models, one key)"),
    baseURL: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o",
    flavor: "openai",
    needsKey: true,
    keyHint: "sk-or-…  (openrouter.ai/keys)",
    modelHint: "e.g. openai/gpt-4o  or  anthropic/claude-sonnet-4-5",
  },
  {
    id: "ollama",
    label: "Ollama  " + dim("(local, no API key needed)"),
    baseURL: "http://localhost:11434/v1",
    model: "llama3.2",
    flavor: "openai",
    needsKey: false,
    keyHint: "",
    modelHint: "Model you pulled, e.g. llama3.2  or  mistral",
  },
  {
    id: "custom",
    label: "Other / custom OpenAI-compatible endpoint",
    baseURL: "",
    model: "",
    flavor: "openai",
    needsKey: true,
    keyHint: "API key for your endpoint",
  },
];

// ---------------------------------------------------------------------------
// Main wizard
// ---------------------------------------------------------------------------

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_PATH = resolve(ROOT, ".env");

async function main() {
  const rl = readline.createInterface({ input, output, terminal: false });

  // Helper that uses rl.question but strips the trailing newline issue
  async function ask(prompt, defaultVal = "") {
    const suffix = defaultVal ? ` ${dim(`[${defaultVal}]`)} ` : " ";
    const answer = await rl.question(prompt + suffix);
    return answer.trim() || defaultVal;
  }

  // ── Banner ──────────────────────────────────────────────────────────────
  print("");
  print(box(
    [
      `${C.bold}${C.cyan}  ✨  Genie Canvas  ✨  ${C.reset}`,
      `${dim("  Interactive setup wizard")}`,
    ],
    C.cyan,
  ));
  print("");

  // ── Prerequisites ────────────────────────────────────────────────────────
  print(b("Checking prerequisites…"));
  const nodeVer = checkNode();
  print(green(`  ✓ Node.js ${nodeVer}`));

  const pnpmVer = checkPnpm();
  if (pnpmVer) {
    print(green(`  ✓ pnpm ${pnpmVer}`));
  } else {
    print(yellow("  ⚠  pnpm not found. Installing globally…"));
    try {
      execSync("npm install -g pnpm", { stdio: "inherit" });
      print(green("  ✓ pnpm installed"));
    } catch {
      print(red("  ✗ Could not install pnpm. Run: npm install -g pnpm"));
      exit(1);
    }
  }
  print("");

  // ── Existing .env ────────────────────────────────────────────────────────
  if (existsSync(ENV_PATH)) {
    print(yellow("  .env file already exists."));
    const overwrite = await ask("  Overwrite it? (y/N)", "N");
    if (!overwrite.toLowerCase().startsWith("y")) {
      print(dim("  Keeping existing .env. Skipping to install step."));
      await installAndStart(rl, ask);
      rl.close();
      return;
    }
    print("");
  }

  // ── Step 1: LLM provider ─────────────────────────────────────────────────
  print(b("Step 1 — LLM Provider"));
  print(dim("  Any OpenAI-compatible API works. Pick one:"));
  print("");
  PROVIDERS.forEach((p, i) => {
    print(`  ${cyan(String(i + 1))}  ${p.label}`);
  });
  print("");

  let providerIdx = -1;
  while (providerIdx < 0 || providerIdx >= PROVIDERS.length) {
    const raw = await ask(`  Choose (1–${PROVIDERS.length})`, "1");
    providerIdx = parseInt(raw, 10) - 1;
    if (isNaN(providerIdx) || providerIdx < 0 || providerIdx >= PROVIDERS.length) {
      print(red(`  Please enter a number between 1 and ${PROVIDERS.length}.`));
      providerIdx = -1;
    }
  }
  const provider = PROVIDERS[providerIdx];
  print(green(`  ✓ ${stripAnsi(provider.label)}`));
  print("");

  // Base URL (custom / override)
  let baseURL = provider.baseURL;
  if (provider.id === "custom" || !provider.baseURL) {
    baseURL = await ask("  Base URL (OpenAI-compatible endpoint)");
    if (!baseURL) { print(red("  Base URL is required.")); exit(1); }
  }

  // Model
  let model = provider.model;
  const modelPrompt = provider.modelHint
    ? `  Model  ${dim("(" + provider.modelHint + ")")}`
    : "  Model";
  model = await ask(modelPrompt, provider.model);

  // API Key
  let apiKey = "dummy"; // ollama doesn't need a real key
  if (provider.needsKey) {
    print(`  ${dim(provider.keyHint)}`);
    apiKey = await askSecret(rl, `  API Key: `);
    if (!apiKey) { print(red("  API key is required.")); exit(1); }
  }

  print("");

  // ── Step 2: Tavily ────────────────────────────────────────────────────────
  print(b("Step 2 — Web Search (optional)"));
  print(dim("  Tavily gives accurate web results. Free tier: app.tavily.com"));
  print(dim("  Without a key, search falls back to DuckDuckGo scraping."));
  const tavilyKey = await askSecret(rl, "  Tavily API key (Enter to skip): ");
  print("");

  // ── Step 3: Port ─────────────────────────────────────────────────────────
  print(b("Step 3 — Server Port"));
  const portRaw = await ask("  Orchestrator port", "8787");
  const port = parseInt(portRaw, 10) || 8787;
  print("");

  // ── Write .env ────────────────────────────────────────────────────────────
  const envContent = `# Generated by Genie Canvas setup wizard
# Edit this file to change your configuration.

LLM_BASE_URL=${baseURL}
LLM_API_KEY=${apiKey}
LLM_MODEL=${model}
LLM_FLAVOR=${provider.flavor}

TAVILY_API_KEY=${tavilyKey}

ORCHESTRATOR_PORT=${port}

# OpenClaw autonomous agent (optional, disabled by default)
OPENCLAW_ENABLED=0
OPENCLAW_URL=http://127.0.0.1:18789
OPENCLAW_MODEL=openclaw
`;

  writeFileSync(ENV_PATH, envContent, "utf8");
  print(green("  ✓ .env written"));
  print("");

  await installAndStart(rl, ask);
  rl.close();
}

// ---------------------------------------------------------------------------
// Install + start
// ---------------------------------------------------------------------------

async function installAndStart(rl, ask) {
  // pnpm install
  print(b("Install dependencies?"));
  const doInstall = await ask("  Run pnpm install now? (Y/n)", "Y");
  if (doInstall.toLowerCase() !== "n") {
    print("");
    print(dim("  Running pnpm install…"));
    try {
      execSync("pnpm install", { cwd: resolve(dirname(fileURLToPath(import.meta.url)), ".."), stdio: "inherit" });
      print(green("\n  ✓ Dependencies installed"));
    } catch {
      print(red("\n  ✗ pnpm install failed. Fix errors above and try again."));
      exit(1);
    }
  }
  print("");

  // Summary
  print(box(
    [
      `${green("✓")} ${b("Setup complete!")}`,
      "",
      `  Start the app:  ${cyan("pnpm dev")}`,
      `  Then open:      ${cyan("http://localhost:5173")}`,
      "",
      dim("  To change settings later, edit .env or re-run:"),
      dim("  node scripts/setup.mjs"),
    ],
    C.green,
  ));
  print("");

  // Offer to start now
  const doStart = await ask("  Start Genie Canvas now? (Y/n)", "Y");
  if (doStart.toLowerCase() !== "n") {
    print("");
    print(dim("  Starting pnpm dev…  (Ctrl+C to stop)"));
    print("");
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const child = spawn("pnpm", ["dev"], { cwd: root, stdio: "inherit", shell: true });
    child.on("exit", (code) => exit(code ?? 0));
  } else {
    print(dim("  Run pnpm dev whenever you're ready. Enjoy! 🎉"));
    print("");
  }
}

main().catch((err) => {
  console.error(red("\nSetup failed:"), err.message ?? err);
  exit(1);
});
