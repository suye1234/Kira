/// <reference types="node" />

import { resolve } from "node:path";
import {
  NodeCommandRunner,
  type CommandResult,
  type CommandRunner,
} from "../process.js";

export type GitFileKind =
  | "added"
  | "copied"
  | "deleted"
  | "ignored"
  | "modified"
  | "renamed"
  | "unmerged"
  | "untracked";

export interface GitFileState {
  path: string;
  originalPath?: string;
  indexStatus: string;
  worktreeStatus: string;
  kind: GitFileKind;
}

export interface WorkspaceSnapshot {
  clean: boolean;
  changedPaths: string[];
  files: GitFileState[];
}

export interface WorkspaceComparison {
  baseline: WorkspaceSnapshot;
  current: WorkspaceSnapshot;
  preExistingPaths: string[];
  newlyChangedPaths: string[];
}

export interface DiffCheckResult {
  passed: boolean;
  exitCode: number;
  output: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
}

export class WorkspaceInspectionError extends Error {
  readonly operation: string;
  readonly cwd: string;
  readonly result: CommandResult;

  constructor(
    message: string,
    operation: string,
    cwd: string,
    result: CommandResult,
  ) {
    super(message);
    this.name = "WorkspaceInspectionError";
    this.operation = operation;
    this.cwd = cwd;
    this.result = result;
  }
}

function classifyFile(indexStatus: string, worktreeStatus: string): GitFileKind {
  const combined = `${indexStatus}${worktreeStatus}`;
  if (combined === "??") return "untracked";
  if (combined === "!!") return "ignored";
  if (combined.includes("U") || ["AA", "DD"].includes(combined)) {
    return "unmerged";
  }
  if (combined.includes("R")) return "renamed";
  if (combined.includes("C")) return "copied";
  if (combined.includes("D")) return "deleted";
  if (combined.includes("A")) return "added";
  return "modified";
}

function parsePorcelainV1(output: string): GitFileState[] {
  const records = output.split("\0");
  const files: GitFileState[] = [];

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (record === undefined || record.length === 0) continue;
    if (record.length < 4 || record[2] !== " ") {
      throw new Error("Git returned an invalid porcelain v1 -z record");
    }

    const indexStatus = record[0] ?? "";
    const worktreeStatus = record[1] ?? "";
    const path = record.slice(3);
    const kind = classifyFile(indexStatus, worktreeStatus);
    let originalPath: string | undefined;

    if (kind === "renamed" || kind === "copied") {
      originalPath = records[index + 1];
      if (originalPath === undefined || originalPath.length === 0) {
        throw new Error("Git returned a rename without its original path");
      }
      index += 1;
    }

    files.push({
      path,
      ...(originalPath === undefined ? {} : { originalPath }),
      indexStatus,
      worktreeStatus,
      kind,
    });
  }

  return files.sort((left, right) => left.path.localeCompare(right.path));
}

export class WorkspaceInspector {
  readonly cwd: string;
  readonly runner: CommandRunner;

  constructor(cwd: string, runner: CommandRunner = new NodeCommandRunner()) {
    this.cwd = resolve(cwd);
    this.runner = runner;
  }

  async captureBaseline(): Promise<WorkspaceSnapshot> {
    return this.captureSnapshot("capture baseline");
  }

  async compare(baseline: WorkspaceSnapshot): Promise<WorkspaceComparison> {
    const current = await this.captureSnapshot("compare workspace");
    const baselinePaths = new Set(baseline.changedPaths);

    return {
      baseline,
      current,
      preExistingPaths: [...baseline.changedPaths],
      newlyChangedPaths: current.changedPaths.filter(
        (path) => !baselinePaths.has(path),
      ),
    };
  }

  async diffCheck(): Promise<DiffCheckResult> {
    const repository = await this.runGit([
      "rev-parse",
      "--is-inside-work-tree",
    ]);
    if (
      repository.timedOut ||
      repository.stdoutTruncated ||
      repository.stderrTruncated ||
      repository.exitCode !== 0 ||
      repository.stdout.trim() !== "true"
    ) {
      throw this.failure("diff check", repository);
    }

    const unstaged = await this.runGit(["diff", "--check"]);
    const unstagedStatus = this.classifyDiffCheckResult(unstaged);
    const staged = await this.runGit(["diff", "--cached", "--check"]);
    const stagedStatus = this.classifyDiffCheckResult(staged);
    const results = [unstaged, staged];
    const output = results
      .flatMap((result) => [result.stdout, result.stderr])
      .filter((value) => value.length > 0)
      .join("\n");
    const passed =
      unstagedStatus === "clean" && stagedStatus === "clean";
    const findingExitCode = results.find(
      (result) => result.exitCode !== 0,
    )?.exitCode;

    return {
      passed,
      exitCode: passed ? 0 : (findingExitCode ?? 1),
      output,
      stdoutTruncated: false,
      stderrTruncated: false,
    };
  }

  private async captureSnapshot(
    operation: string,
  ): Promise<WorkspaceSnapshot> {
    const result = await this.runGit([
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
    ]);
    if (
      result.timedOut ||
      result.exitCode !== 0 ||
      result.stdoutTruncated ||
      result.stderrTruncated
    ) {
      throw this.failure(operation, result);
    }

    let files: GitFileState[];
    try {
      files = parsePorcelainV1(result.stdout);
    } catch (error) {
      throw new WorkspaceInspectionError(
        `${operation} failed: ${
          error instanceof Error ? error.message : "invalid Git output"
        }`,
        operation,
        this.cwd,
        result,
      );
    }

    return {
      clean: files.length === 0,
      changedPaths: files.map((file) => file.path),
      files,
    };
  }

  private runGit(args: string[]): Promise<CommandResult> {
    return this.runner.run("git", args, { cwd: this.cwd });
  }

  private classifyDiffCheckResult(
    result: CommandResult,
  ): "clean" | "finding" {
    const hasFindingOutput =
      result.stdout.trim().length > 0 || result.stderr.trim().length > 0;
    const isWhitespaceFinding =
      (result.exitCode === 1 || result.exitCode === 2) &&
      hasFindingOutput;

    if (
      result.timedOut ||
      result.stdoutTruncated ||
      result.stderrTruncated ||
      (result.exitCode !== 0 && !isWhitespaceFinding)
    ) {
      throw this.failure("diff check", result);
    }

    return result.exitCode === 0 ? "clean" : "finding";
  }

  private failure(
    operation: string,
    result: CommandResult,
  ): WorkspaceInspectionError {
    const detail = result.stderr.trim() || result.stdout.trim();
    return new WorkspaceInspectionError(
      `${operation} failed${detail.length === 0 ? "" : `: ${detail}`}`,
      operation,
      this.cwd,
      result,
    );
  }
}
