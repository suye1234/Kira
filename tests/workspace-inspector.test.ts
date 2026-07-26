import { execFile } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  NodeCommandRunner,
  type CommandResult,
} from "../src/process.js";
import {
  WorkspaceInspectionError,
  WorkspaceInspector,
} from "../src/git/workspace-inspector.js";

const execFileAsync = promisify(execFile);
const temporaryRoots: string[] = [];

async function makeTemporaryRoot(prefix = "kira-workspace-"): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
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

  it("separates paths newly changed after the baseline from pre-existing paths", async () => {
    const cwd = await makeRepository();
    await writeFile(join(cwd, "tracked.txt"), "pre-existing\n", "utf8");
    const inspector = new WorkspaceInspector(cwd);
    const baseline = await inspector.captureBaseline();
    await writeFile(join(cwd, "tracked.txt"), "edited again\n", "utf8");
    await writeFile(join(cwd, "new after baseline.txt"), "new\n", "utf8");

    const comparison = await inspector.compare(baseline);

    expect(comparison.preExistingPaths).toEqual(["tracked.txt"]);
    expect(comparison.newlyChangedPaths).toEqual(["new after baseline.txt"]);
    expect(comparison.current.changedPaths).toEqual([
      "new after baseline.txt",
      "tracked.txt",
    ]);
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
    expect(comparison.newlyChangedPaths).toEqual([]);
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
      result: expect.objectContaining({ exitCode: 129 }),
      message: expect.stringMatching(/not a git repository/i),
    });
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

  it("accepts an explicit environment without inheriting through a shell", async () => {
    const cwd = await makeTemporaryRoot();
    const runner = new NodeCommandRunner();

    const result = await runner.run(
      process.execPath,
      ["-e", "process.stdout.write(process.env.KIRA_TEST_VALUE ?? '')"],
      {
        cwd,
        env: { ...process.env, KIRA_TEST_VALUE: "available" },
      },
    );

    expect(result.stdout).toBe("available");
  });
});
