import { describe, expect, it } from "vitest";
import {
  DecisionJsonSchema,
  DecisionSchema,
  TaskBriefSchema,
  WorkerResultJsonSchema,
  WorkerResultSchema,
} from "../src/protocol.js";

const taskBrief = {
  title: "Add a command",
  goal: "Add /status",
  context: ["Kira is a terminal application"],
  constraints: ["Do not push"],
  acceptanceCriteria: ["Command prints project path"],
  verificationCommands: ["npm test"],
  riskLevel: "low" as const,
};

const commonWorkerResult = {
  summary: "Implemented and verified",
  changedFiles: ["src/status.ts"],
  verification: [
    {
      command: "npm test",
      passed: true,
      output: "All tests passed",
    },
  ],
  risks: [],
};

function expectObjectsToBeStrict(schema: unknown): void {
  if (Array.isArray(schema)) {
    for (const item of schema) {
      expectObjectsToBeStrict(item);
    }
    return;
  }

  if (schema === null || typeof schema !== "object") {
    return;
  }

  const object = schema as Record<string, unknown>;
  if (object.type === "object") {
    expect(object.additionalProperties).toBe(false);
  }

  for (const value of Object.values(object)) {
    expectObjectsToBeStrict(value);
  }
}

describe("TaskBriefSchema", () => {
  it("rejects empty acceptance criteria", () => {
    expect(() =>
      TaskBriefSchema.parse({
        ...taskBrief,
        acceptanceCriteria: [],
      }),
    ).toThrow();
  });

  it("rejects unknown properties", () => {
    expect(() =>
      TaskBriefSchema.parse({
        ...taskBrief,
        extra: true,
      }),
    ).toThrow();
  });
});

describe("DecisionSchema", () => {
  it("accepts a direct response", () => {
    expect(
      DecisionSchema.parse({ action: "respond", response: "Hello" }),
    ).toEqual({ action: "respond", response: "Hello" });
  });

  it("accepts a delegation with a complete task brief", () => {
    expect(
      DecisionSchema.parse({
        action: "delegate",
        response: "I will delegate this bounded change.",
        taskBrief,
      }),
    ).toEqual({
      action: "delegate",
      response: "I will delegate this bounded change.",
      taskBrief,
    });
  });

  it("accepts a request for user input", () => {
    expect(
      DecisionSchema.parse({
        action: "ask_user",
        question: "Which output format should I use?",
        reason: "The requirement is ambiguous.",
      }),
    ).toEqual({
      action: "ask_user",
      question: "Which output format should I use?",
      reason: "The requirement is ambiguous.",
    });
  });

  it("rejects unknown properties", () => {
    expect(() =>
      DecisionSchema.parse({
        action: "respond",
        response: "Hello",
        extra: true,
      }),
    ).toThrow();
  });
});

describe("WorkerResultSchema", () => {
  it.each(["completed", "failed"] as const)(
    "accepts a %s result",
    (status) => {
      expect(
        WorkerResultSchema.parse({
          status,
          ...commonWorkerResult,
        }),
      ).toEqual({
        status,
        ...commonWorkerResult,
      });
    },
  );

  it("requires a non-empty question when input is needed", () => {
    const result = {
      status: "needs_input",
      ...commonWorkerResult,
    };

    expect(() => WorkerResultSchema.parse(result)).toThrow();
    expect(() =>
      WorkerResultSchema.parse({ ...result, question: "" }),
    ).toThrow();
    expect(
      WorkerResultSchema.parse({
        ...result,
        question: "Which database should I target?",
      }),
    ).toEqual({
      ...result,
      question: "Which database should I target?",
    });
  });

  it("rejects unknown properties on results and verification items", () => {
    expect(() =>
      WorkerResultSchema.parse({
        status: "completed",
        ...commonWorkerResult,
        extra: true,
      }),
    ).toThrow();

    expect(() =>
      WorkerResultSchema.parse({
        status: "completed",
        ...commonWorkerResult,
        verification: [
          {
            ...commonWorkerResult.verification[0],
            extra: true,
          },
        ],
      }),
    ).toThrow();
  });
});

describe("Codex JSON schemas", () => {
  it("exports a self-contained strict schema with all decision variants", () => {
    expect(JSON.stringify(DecisionJsonSchema)).not.toContain('"$ref"');
    expect(DecisionJsonSchema.oneOf).toHaveLength(3);
    expect(
      DecisionJsonSchema.oneOf.map(
        (variant) => variant.properties.action.const,
      ),
    ).toEqual(["respond", "ask_user", "delegate"]);
    expectObjectsToBeStrict(DecisionJsonSchema);
  });

  it("exports a self-contained strict schema with all worker requirements", () => {
    expect(JSON.stringify(WorkerResultJsonSchema)).not.toContain('"$ref"');
    expect(WorkerResultJsonSchema.oneOf).toHaveLength(3);
    expect(
      WorkerResultJsonSchema.oneOf.map(
        (variant) => variant.properties.status.const,
      ),
    ).toEqual(["completed", "failed", "needs_input"]);
    expect(
      WorkerResultJsonSchema.oneOf[2]?.required,
    ).toContain("question");
    expect(
      WorkerResultJsonSchema.oneOf[0]?.required,
    ).not.toContain("question");
    expectObjectsToBeStrict(WorkerResultJsonSchema);
  });
});
