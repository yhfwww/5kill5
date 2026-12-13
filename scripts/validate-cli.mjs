import { spawnSync } from "node:child_process";
import { rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const python = process.env.PYTHON || "python";
const env = {
  ...process.env,
  PYTHONPATH: "src",
  FIVEKILL5_HOME: mkdtempSync(join(tmpdir(), "5kill5-home-"))
};
const target = mkdtempSync(join(tmpdir(), "5kill5-target-"));

function run(args, options = {}) {
  const result = spawnSync(python, ["-m", "fivekill5_cli", ...args], {
    encoding: "utf8",
    env,
    ...options
  });
  if (result.status !== 0) {
    throw new Error(`command failed: ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout;
}

try {
  run(["--version"]);
  run(["auth", "login"]);
  run(["device", "register", "--name", "CI device"]);
  run(["targets", "set", "--agent", "codex", "--path", target]);
  run(["profiles", "--manifest", "fixtures/demo-release.json"]);
  const plan = run(["plan", "--manifest", "fixtures/demo-release.json", "--target", target]);
  if (!plan.includes("add") || !plan.includes("code-review")) {
    throw new Error(`unexpected plan output:\n${plan}`);
  }
  run(["apply", "--manifest", "fixtures/demo-release.json", "--target", target, "--yes"]);
  const status = run(["status", "--target", target]);
  if (!status.includes("code-review")) {
    throw new Error(`unexpected status output:\n${status}`);
  }
  run(["rollback", "--target", target]);
  console.log("5KILL5 Typer CLI validated");
} finally {
  rmSync(env.FIVEKILL5_HOME, { recursive: true, force: true });
  rmSync(target, { recursive: true, force: true });
}
