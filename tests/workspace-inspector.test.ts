import { execFile } from "node:child_process";
import {
  access,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  CommandExecutionError,
  NodeCommandRunner,
  type CommandResult,
  type CommandRunner,
} from "../src/process.js";
import {
  WorkspaceInspectionError,
  WorkspaceInspector,
} from "../src/git/workspace-inspector.js";

const execFileAsync = promisify(execFile);
const temporaryRoots: string[] = [];

function commandResult(
  overrides: Partial<CommandResult> = {},
): CommandResult {
  return {
    command: "git",
    args: [],
    exitCode: 0,
    signal: null,
    stdout: "",
    stderr: "",
    stdoutTruncated: false,
    stderrTruncated: false,
    timedOut: false,
    durationMs: 1,
    ...overrides,
  };
}

class SequenceCommandRunner implements CommandRunner {
  readonly calls: Array<{ command: string; args: string[] }> = [];
  readonly results: CommandResult[];

  constructor(results: CommandResult[]) {
    this.results = [...results];
  }

  async run(command: string, args: string[]): Promise<CommandResult> {
    this.calls.push({ command, args: [...args] });
    const result = this.results.shift();
    if (result === undefined) {
      throw new Error("No fake command result remains");
    }
    return result;
  }
}

async function makeTemporaryRoot(prefix = "kira-workspace-"): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

async function waitForFile(path: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await access(path);
      return;
    } catch {
      await new Promise((resolveWait) => setTimeout(resolveWait, 10));
    }
  }
  throw new Error(`Timed out waiting for readiness file: ${path}`);
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    encoding: "utf8",
  });
  return stdout;
}

async function makeRepository(): Promise<string> {
  const root = await makeTemporaryRoot();
  await git(root, ["init", "--quiet"]);
  await git(root, ["config", "user.name", "Kira Tests"]);
  await git(root, ["config", "user.email", "kira-tests@example.invalid"]);
  await writeFile(join(root, "tracked.txt"), "original\n", "utf8");
  await git(root, ["add", "tracked.txt"]);
  await git(root, ["commit", "--quiet", "-m", "initial"]);
  return root;
}

async function rawRepositoryEvidence(cwd: string): Promise<{
  status: string;
  cachedDiff: string;
  worktreeDiff: string;
  files: Record<string, string>;
}> {
  const status = await git(cwd, ["status", "--porcelain=v1", "-z"]);
  const cachedDiff = await git(cwd, ["diff", "--cached", "--binary"]);
  const worktreeDiff = await git(cwd, ["diff", "--binary"]);
  const files: Record<string, string> = {};

  for (const path of ["tracked.txt", "staged.txt", "untracked.txt"]) {
    try {
      files[path] = await readFile(join(cwd, path), "utf8");
    } catch {
      // Absence is part of the evidence.
    }
  }

  return { status, cachedDiff, worktreeDiff, files };
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })),
  );
});

describe("WorkspaceInspector", () => {
  it("captures a clean committed repository", async () => {
    const cwd = await makeRepository();
    const inspector = new WorkspaceInspector(cwd);

    const baseline = await inspector.captureBaseline();

    expect(baseline.clean).toBe(true);
    expect(baseline.changedPaths).toEqual([]);
    expect(baseline.files).toEqual([]);
  });

  it("captures pre-existing modified and untracked paths", async () => {
    const cwd = await makeRepository();
    await writeFile(join(cwd, "tracked.txt"), "modified\n", "utf8");
    await writeFile(join(cwd, "untracked.txt"), "new\n", "utf8");

    const baseline = await new WorkspaceInspector(cwd).captureBaseline();

    expect(baseline.clean).toBe(false);
    expect(baseline.changedPaths).toEqual(["tracked.txt", "untracked.txt"]);
    expect(baseline.files).toEqual([
      expect.objectContaining({
        path: "tracked.txt",
        indexStatus: " ",
        worktreeStatus: "M",
        kind: "modified",
      }),
      expect.objectContaining({
        path: "untracked.txt",
        indexStatus: "?",
        worktreeStatus: "?",
        kind: "untracked",
      }),
    ]);
  });

  it("excludes Kira-owned state from workspace evidence", async () => {
    const cwd = await makeRepository();
    await mkdir(join(cwd, ".kira", "sessions"), { recursive: true });
    await writeFile(join(cwd, ".kira", "sessions", "state.json"), "{}\n", "utf8");
    await writeFile(join(cwd, "user-change.txt"), "changed\n", "utf8");

    const baseline = await new WorkspaceInspector(cwd).captureBaseline();

    expect(baseline.changedPaths).toEqual(["user-change.txt"]);
  });

  it("separates paths newly changed after the baseline from pre-existing paths", async () => {
    const cwd = await makeRepository();
    await writeFile(join(cwd, "tracked.txt"), "pre-existing\n", "utf8");
    const inspector = new WorkspaceInspector(cwd);
    const baseline = await inspector.captureBaseline();
    await writeFile(join(cwd, "tracked.txt"), "edited again\n", "utf8");
    await writeFile(join(cwd, "new after baseline.txt"), "new\n", "utf8");

    const comparison = await inspector.compare(baseline);

    expect(comparison.preExistingPaths).toEqual(["tracked.txt"]);
    expect(comparison.newlyChangedPaths).toEqual([
      "new after baseline.txt",
      "tracked.txt",
    ]);
    expect(comparison.current.changedPaths).toEqual([
      "new after baseline.txt",
      "tracked.txt",
    ]);
  });

  it("attributes a new edit to a path that was already dirty at the baseline", async () => {
    const cwd = await makeRepository();
    await writeFile(join(cwd, "tracked.txt"), "user edit\n", "utf8");
    const inspector = new WorkspaceInspector(cwd);
    const baseline = await inspector.captureBaseline();

    await writeFile(join(cwd, "tracked.txt"), "worker edit\n", "utf8");

    const comparison = await inspector.compare(baseline);

    expect(comparison.preExistingPaths).toEqual(["tracked.txt"]);
    expect(comparison.newlyChangedPaths).toEqual(["tracked.txt"]);
  });

  it("keeps baseline paths identified as pre-existing even when later resolved", async () => {
    const cwd = await makeRepository();
    await writeFile(join(cwd, "tracked.txt"), "pre-existing\n", "utf8");
    const inspector = new WorkspaceInspector(cwd);
    const baseline = await inspector.captureBaseline();
    await writeFile(join(cwd, "tracked.txt"), "original\n", "utf8");

    const comparison = await inspector.compare(baseline);

    expect(comparison.current.clean).toBe(true);
    expect(comparison.preExistingPaths).toEqual(["tracked.txt"]);
    expect(comparison.newlyChangedPaths).toEqual(["tracked.txt"]);
  });

  it("parses spaces and NUL-delimited rename records without losing the original path", async () => {
    const cwd = await makeRepository();
    await writeFile(join(cwd, "old name.txt"), "rename me\n", "utf8");
    await git(cwd, ["add", "old name.txt"]);
    await git(cwd, ["commit", "--quiet", "-m", "add spaced path"]);
    await git(cwd, ["mv", "old name.txt", "new name.txt"]);

    const snapshot = await new WorkspaceInspector(cwd).captureBaseline();

    expect(snapshot.changedPaths).toEqual(["new name.txt"]);
    expect(snapshot.files).toEqual([
      expect.objectContaining({
        path: "new name.txt",
        originalPath: "old name.txt",
        indexStatus: "R",
        worktreeStatus: " ",
        kind: "renamed",
      }),
    ]);
  });

  it("represents staged, unstaged, untracked, deleted, and renamed states", async () => {
    const cwd = await makeRepository();
    await writeFile(join(cwd, "staged.txt"), "initial\n", "utf8");
    await writeFile(join(cwd, "deleted.txt"), "delete me\n", "utf8");
    await writeFile(join(cwd, "rename-source.txt"), "rename me\n", "utf8");
    await git(cwd, ["add", "."]);
    await git(cwd, ["commit", "--quiet", "-m", "fixtures"]);

    await writeFile(join(cwd, "staged.txt"), "staged change\n", "utf8");
    await git(cwd, ["add", "staged.txt"]);
    await writeFile(join(cwd, "tracked.txt"), "unstaged change\n", "utf8");
    await writeFile(join(cwd, "untracked.txt"), "untracked\n", "utf8");
    await rm(join(cwd, "deleted.txt"));
    await git(cwd, ["mv", "rename-source.txt", "renamed.txt"]);

    const snapshot = await new WorkspaceInspector(cwd).captureBaseline();
    const byPath = Object.fromEntries(
      snapshot.files.map((file) => [file.path, file]),
    );

    expect(byPath["staged.txt"]).toMatchObject({
      indexStatus: "M",
      worktreeStatus: " ",
      kind: "modified",
    });
    expect(byPath["tracked.txt"]).toMatchObject({
      indexStatus: " ",
      worktreeStatus: "M",
      kind: "modified",
    });
    expect(byPath["untracked.txt"]).toMatchObject({
      indexStatus: "?",
      worktreeStatus: "?",
      kind: "untracked",
    });
    expect(byPath["deleted.txt"]).toMatchObject({
      indexStatus: " ",
      worktreeStatus: "D",
      kind: "deleted",
    });
    expect(byPath["renamed.txt"]).toMatchObject({
      originalPath: "rename-source.txt",
      indexStatus: "R",
      kind: "renamed",
    });
  });

  it("reports diff-check success and whitespace errors without modifying files", async () => {
    const cwd = await makeRepository();
    const inspector = new WorkspaceInspector(cwd);

    const clean = await inspector.diffCheck();
    await writeFile(join(cwd, "tracked.txt"), "trailing whitespace   \n", "utf8");
    const before = await readFile(join(cwd, "tracked.txt"), "utf8");
    const invalid = await inspector.diffCheck();
    const after = await readFile(join(cwd, "tracked.txt"), "utf8");

    expect(clean).toMatchObject({ passed: true, exitCode: 0, output: "" });
    expect(invalid.passed).toBe(false);
    expect(invalid.exitCode).not.toBe(0);
    expect(invalid.output).toContain("trailing whitespace");
    expect(after).toBe(before);
  });

  it("reports trailing whitespace in staged changes", async () => {
    const cwd = await makeRepository();
    await writeFile(
      join(cwd, "tracked.txt"),
      "staged trailing whitespace   \n",
      "utf8",
    );
    await git(cwd, ["add", "tracked.txt"]);

    const result = await new WorkspaceInspector(cwd).diffCheck();

    expect(result.passed).toBe(false);
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("tracked.txt");
    expect(result.output).toContain("trailing whitespace");
  });

  it("throws a typed error when diff-check runs outside a Git repository", async () => {
    const cwd = await makeTemporaryRoot();

    await expect(
      new WorkspaceInspector(cwd).diffCheck(),
    ).rejects.toMatchObject({
      name: "WorkspaceInspectionError",
      operation: "diff check",
      cwd,
      result: expect.objectContaining({ exitCode: expect.any(Number) }),
      message: expect.stringMatching(/not a git repository/i),
    });
  });

  it("accepts portable whitespace-finding exit codes and stderr output", async () => {
    const cwd = await makeTemporaryRoot();
    const runner = new SequenceCommandRunner([
      commandResult({ stdout: "true\n" }),
      commandResult({
        exitCode: 1,
        stderr: "tracked.txt:1: trailing whitespace.\n",
      }),
      commandResult(),
    ]);

    const result = await new WorkspaceInspector(cwd, runner).diffCheck();

    expect(result).toMatchObject({
      passed: false,
      exitCode: 1,
      output: "tracked.txt:1: trailing whitespace.\n",
    });
    expect(runner.calls.map((call) => call.args)).toEqual([
      ["rev-parse", "--is-inside-work-tree"],
      ["diff", "--check"],
      ["diff", "--cached", "--check"],
    ]);
  });

  it("rejects fatal and truncated diff-check command outcomes", async () => {
    const cwd = await makeTemporaryRoot();
    const fatalRunner = new SequenceCommandRunner([
      commandResult({ stdout: "true\n" }),
      commandResult({ exitCode: 128, stderr: "fatal: bad revision\n" }),
    ]);
    const truncatedRunner = new SequenceCommandRunner([
      commandResult({ stdout: "true\n" }),
      commandResult({
        exitCode: 1,
        stdout: "tracked.txt:1: trailing",
        stdoutTruncated: true,
      }),
    ]);

    await expect(
      new WorkspaceInspector(cwd, fatalRunner).diffCheck(),
    ).rejects.toMatchObject({
      name: "WorkspaceInspectionError",
      operation: "diff check",
      result: expect.objectContaining({ exitCode: 128 }),
      message: expect.stringContaining("fatal: bad revision"),
    });
    await expect(
      new WorkspaceInspector(cwd, truncatedRunner).diffCheck(),
    ).rejects.toMatchObject({
      name: "WorkspaceInspectionError",
      operation: "diff check",
      result: expect.objectContaining({ stdoutTruncated: true }),
    });
  });

  it("requires the read-only repository probe to affirm a work tree", async () => {
    const cwd = await makeTemporaryRoot();
    const runner = new SequenceCommandRunner([
      commandResult({ stdout: "false\n" }),
    ]);

    await expect(
      new WorkspaceInspector(cwd, runner).diffCheck(),
    ).rejects.toMatchObject({
      name: "WorkspaceInspectionError",
      operation: "diff check",
    });
    expect(runner.calls.map((call) => call.args)).toEqual([
      ["rev-parse", "--is-inside-work-tree"],
    ]);
  });

  it("wraps non-Git directory failures in WorkspaceInspectionError", async () => {
    const cwd = await makeTemporaryRoot();
    const inspector = new WorkspaceInspector(cwd);

    await expect(inspector.captureBaseline()).rejects.toMatchObject({
      name: "WorkspaceInspectionError",
      operation: "capture baseline",
      cwd,
    });

    try {
      await inspector.captureBaseline();
      expect.fail("Expected captureBaseline to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(WorkspaceInspectionError);
      expect((error as WorkspaceInspectionError).result.exitCode).not.toBe(0);
    }
  });

  it("rejects truncated Git status rather than accepting incomplete evidence", async () => {
    const cwd = await makeRepository();
    await writeFile(join(cwd, "a long untracked path.txt"), "new\n", "utf8");
    const inspector = new WorkspaceInspector(
      cwd,
      new NodeCommandRunner({ maxOutputBytes: 8 }),
    );

    await expect(inspector.captureBaseline()).rejects.toMatchObject({
      name: "WorkspaceInspectionError",
      operation: "capture baseline",
      result: expect.objectContaining({ stdoutTruncated: true }),
    });
  });

  it("does not change Git, index, or worktree evidence during inspection", async () => {
    const cwd = await makeRepository();
    await writeFile(join(cwd, "tracked.txt"), "unstaged\n", "utf8");
    await writeFile(join(cwd, "staged.txt"), "staged\n", "utf8");
    await git(cwd, ["add", "staged.txt"]);
    await writeFile(join(cwd, "untracked.txt"), "untracked\n", "utf8");
    const before = await rawRepositoryEvidence(cwd);
    const inspector = new WorkspaceInspector(cwd);

    const baseline = await inspector.captureBaseline();
    await inspector.compare(baseline);
    await inspector.diffCheck();

    await expect(rawRepositoryEvidence(cwd)).resolves.toEqual(before);
  });
});

describe("NodeCommandRunner", () => {
  it.each([
    ["zero", 0],
    ["negative", -1],
    ["NaN", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
  ])(
    "rejects a %s timeout before starting the child",
    async (_label, timeoutMs) => {
      const cwd = await makeTemporaryRoot();
      const marker = join(cwd, "child-started");
      const runner = new NodeCommandRunner();

      await expect(
        runner.run(
          process.execPath,
          [
            "-e",
            "require('node:fs').writeFileSync(process.argv[1], 'started')",
            marker,
          ],
          { cwd, timeoutMs },
        ),
      ).rejects.toBeInstanceOf(RangeError);
      await new Promise((resolve) => setTimeout(resolve, 50));
      await expect(readFile(marker, "utf8")).rejects.toMatchObject({
        code: "ENOENT",
      });
    },
  );

  it("rejects malformed process inputs before spawn", async () => {
    const cwd = await makeTemporaryRoot();
    const runner = new NodeCommandRunner();

    await expect(runner.run("", [], { cwd })).rejects.toBeInstanceOf(
      TypeError,
    );
    await expect(
      runner.run(process.execPath, ["invalid\0argument"], { cwd }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      runner.run(process.execPath, [], { cwd: "invalid\0cwd" }),
    ).rejects.toBeInstanceOf(TypeError);
    expect(() => new NodeCommandRunner({ maxOutputBytes: 0 })).toThrow(
      RangeError,
    );
  });

  it("passes shell metacharacters literally without invoking a shell", async () => {
    const cwd = await makeTemporaryRoot();
    const marker = join(cwd, "must-not-exist");
    const runner = new NodeCommandRunner();
    const argument = `literal; touch ${marker}`;

    const result = await runner.run(
      process.execPath,
      ["-e", "process.stdout.write(process.argv[1])", argument],
      { cwd },
    );

    expect(result).toMatchObject({
      exitCode: 0,
      stdout: argument,
      stderr: "",
      timedOut: false,
    });
    await expect(readFile(marker, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("delivers stdin and returns non-zero exits as structured results", async () => {
    const cwd = await makeTemporaryRoot();
    const runner = new NodeCommandRunner();

    const result = await runner.run(
      process.execPath,
      [
        "-e",
        "process.stdin.setEncoding('utf8'); let value=''; process.stdin.on('data', chunk => value += chunk); process.stdin.on('end', () => { process.stdout.write(value); process.stderr.write('failed'); process.exitCode = 7; });",
      ],
      { cwd, stdin: "hello over stdin" },
    );

    expect(result).toMatchObject({
      exitCode: 7,
      stdout: "hello over stdin",
      stderr: "failed",
      timedOut: false,
      signal: null,
    });
  });

  it("terminates timed-out children and reports the timeout", async () => {
    const cwd = await makeTemporaryRoot();
    const runner = new NodeCommandRunner();

    const result = await runner.run(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      { cwd, timeoutMs: 25 },
    );

    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(result.signal).toMatch(/^SIG/);
  });

  it.runIf(process.platform !== "win32")(
    "terminates an aborted process group without marking it as timed out",
    async () => {
      const cwd = await makeTemporaryRoot();
      const ready = join(cwd, "abort-ready");
      const heartbeat = join(cwd, "abort-heartbeat");
      const runner = new NodeCommandRunner({ killGraceMs: 25 });
      const controller = new AbortController();
      const childCode =
        "const fs=require('node:fs'); fs.writeFileSync(process.argv[1], 'ready');" +
        "setInterval(() => fs.appendFileSync(process.argv[2], 'x'), 10);";
      const parentCode =
        "const {spawn}=require('node:child_process');" +
        "spawn(process.execPath,['-e',process.argv[1],process.argv[2],process.argv[3]],{stdio:'ignore'});" +
        "setInterval(() => {}, 1000);";
      const run = runner.run(
        process.execPath,
        ["-e", parentCode, childCode, ready, heartbeat],
        { cwd, signal: controller.signal },
      );
      await waitForFile(ready, 700);
      await waitForFile(heartbeat, 700);
      controller.abort();
      const result = await run;
      const heartbeatAtSettle = await readFile(heartbeat, "utf8");
      await new Promise((resolve) => setTimeout(resolve, 75));

      expect(result).toMatchObject({ timedOut: false, aborted: true });
      expect(result.signal).toMatch(/^SIG/);
      expect(await readFile(heartbeat, "utf8")).toBe(heartbeatAtSettle);
    },
    5_000,
  );

  it.runIf(process.platform !== "win32")(
    "escalates when a timed-out child ignores SIGTERM",
    async () => {
      const cwd = await makeTemporaryRoot();
      const ready = join(cwd, "term-handler-ready");
      const runner = new NodeCommandRunner({ killGraceMs: 50 });
      const startedAt = Date.now();

      const run = runner.run(
        process.execPath,
        [
          "-e",
          "const fs=require('node:fs');" +
            "process.on('SIGTERM', () => {});" +
            "fs.writeFileSync(process.argv[1], 'ready');" +
            "setInterval(() => {}, 1000)",
          ready,
        ],
        { cwd, timeoutMs: 1_000 },
      );
      await waitForFile(ready, 700);
      const result = await run;

      expect(result.timedOut).toBe(true);
      expect(result.signal).toBe("SIGKILL");
      expect(Date.now() - startedAt).toBeLessThan(2_000);
    },
  );

  it.runIf(process.platform !== "win32")(
    "terminates descendants that inherit pipes and stops their heartbeat",
    async () => {
      const cwd = await makeTemporaryRoot();
      const heartbeat = join(cwd, "grandchild-heartbeat");
      const runner = new NodeCommandRunner({ killGraceMs: 50 });
      const grandchildCode =
        "const fs=require('node:fs'); const path=process.argv[1];" +
        "fs.writeFileSync(path, 'x');" +
        "const beat=setInterval(() => fs.appendFileSync(path, 'x'), 20);" +
        "setTimeout(() => { clearInterval(beat); process.exit(0); }, 1500);";
      const parentCode =
        "const {spawn}=require('node:child_process');" +
        "spawn(process.execPath, ['-e', process.argv[1], process.argv[2]]," +
        "{stdio:['ignore','inherit','inherit']});" +
        "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);";
      const startedAt = Date.now();

      const run = runner.run(
        process.execPath,
        ["-e", parentCode, grandchildCode, heartbeat],
        { cwd, timeoutMs: 1_000 },
      );
      await waitForFile(heartbeat, 700);
      const result = await run;
      const settledAfterMs = Date.now() - startedAt;
      const heartbeatAtSettle = await readFile(heartbeat, "utf8");
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(result.timedOut).toBe(true);
      expect(settledAfterMs).toBeLessThan(2_000);
      expect(await readFile(heartbeat, "utf8")).toBe(heartbeatAtSettle);
    },
    5_000,
  );

  it.runIf(process.platform !== "win32")(
    "keeps escalation alive after the direct parent closes its pipes",
    async () => {
      const cwd = await makeTemporaryRoot();
      const ready = join(cwd, "detached-ready");
      const heartbeat = join(cwd, "detached-heartbeat");
      const processModuleUrl = pathToFileURL(
        resolve("src/process.ts"),
      ).href;
      const grandchildCode =
        "const fs=require('node:fs');" +
        "const ready=process.argv[1], heartbeat=process.argv[2];" +
        "process.on('SIGTERM', () => {});" +
        "fs.writeFileSync(heartbeat, 'x'); fs.writeFileSync(ready, 'ready');" +
        "const beat=setInterval(() => fs.appendFileSync(heartbeat, 'x'), 20);" +
        "setTimeout(() => { clearInterval(beat); process.exit(0); }, 2500);";
      const parentCode =
        "const {spawn}=require('node:child_process');" +
        `spawn(process.execPath, ['-e', ${JSON.stringify(
          grandchildCode,
        )}, process.argv[1], process.argv[2]], {stdio:'ignore'});` +
        "setInterval(() => {}, 1000);";
      const harnessCode =
        `import {NodeCommandRunner} from ${JSON.stringify(
          processModuleUrl,
        )};` +
        "const fs=await import('node:fs/promises');" +
        "const [cwd,ready,heartbeat,parentCode]=process.argv.slice(1);" +
        "const runner=new NodeCommandRunner({killGraceMs:400});" +
        "const run=runner.run(process.execPath,['-e',parentCode,ready,heartbeat]," +
        "{cwd,timeoutMs:800});" +
        "const deadline=Date.now()+700;" +
        "while(Date.now()<deadline){" +
        "try{await fs.access(ready);break}catch{await new Promise(r=>setTimeout(r,10))}}" +
        "await fs.access(ready); process.stdout.write('READY\\n');" +
        "const result=await run;" +
        "process.stdout.write(`DONE ${result.timedOut}\\n`);";

      const { stdout } = await execFileAsync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "-e",
          harnessCode,
          cwd,
          ready,
          heartbeat,
          parentCode,
        ],
        { cwd: resolve("."), encoding: "utf8", timeout: 4_000 },
      );
      const heartbeatAtSettle = await readFile(heartbeat, "utf8");
      await new Promise((resolveWait) => setTimeout(resolveWait, 150));

      expect(stdout).toContain("READY\n");
      expect(stdout).toContain("DONE true\n");
      expect(await readFile(heartbeat, "utf8")).toBe(heartbeatAtSettle);
    },
    6_000,
  );

  it("bounds captured output and reports truncation", async () => {
    const cwd = await makeTemporaryRoot();
    const runner = new NodeCommandRunner({ maxOutputBytes: 32 });

    const result: CommandResult = await runner.run(
      process.execPath,
      [
        "-e",
        "process.stdout.write('o'.repeat(100)); process.stderr.write('e'.repeat(100));",
      ],
      { cwd },
    );

    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(32);
    expect(Buffer.byteLength(result.stderr)).toBeLessThanOrEqual(32);
    expect(result.stdoutTruncated).toBe(true);
    expect(result.stderrTruncated).toBe(true);
  });

  it("keeps truncated output valid UTF-8 within the public byte cap", async () => {
    const cwd = await makeTemporaryRoot();
    const runner = new NodeCommandRunner({ maxOutputBytes: 2 });

    const result = await runner.run(
      process.execPath,
      ["-e", "process.stdout.write('€')"],
      { cwd },
    );

    expect(Buffer.byteLength(result.stdout, "utf8")).toBeLessThanOrEqual(2);
    expect(result.stdout).not.toContain("\uFFFD");
    expect(result.stdoutTruncated).toBe(true);
  });

  it("merges environment overrides while preserving PATH", async () => {
    const cwd = await makeTemporaryRoot();
    const runner = new NodeCommandRunner();

    const result = await runner.run(
      process.execPath,
      [
        "-e",
        "process.stdout.write(`${process.env.KIRA_TEST_VALUE ?? ''}|${process.env.PATH ? 'path' : 'missing'}`)",
      ],
      {
        cwd,
        env: { KIRA_TEST_VALUE: "available" },
      },
    );

    expect(result.stdout).toBe("available|path");
  });

  it("wraps spawn failures in CommandExecutionError", async () => {
    const cwd = await makeTemporaryRoot();
    const runner = new NodeCommandRunner();

    await expect(
      runner.run("kira-command-that-does-not-exist", [], { cwd }),
    ).rejects.toMatchObject({
      name: "CommandExecutionError",
      command: "kira-command-that-does-not-exist",
      args: [],
      cwd,
      cause: expect.any(Error),
    });

    try {
      await runner.run("kira-command-that-does-not-exist", [], { cwd });
      expect.fail("Expected the command to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(CommandExecutionError);
    }
  });

  it("returns the child result when it exits before consuming stdin", async () => {
    const cwd = await makeTemporaryRoot();
    const runner = new NodeCommandRunner();

    const result = await runner.run(
      process.execPath,
      ["-e", "process.exit(0)"],
      { cwd, stdin: "x".repeat(2 * 1024 * 1024) },
    );

    expect(result).toMatchObject({
      exitCode: 0,
      timedOut: false,
      stdout: "",
      stderr: "",
    });
  });
});
