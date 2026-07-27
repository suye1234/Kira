import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import {
  DecisionEnvelopeSchema,
  DecisionJsonSchema,
  DecisionSchema,
  TaskBriefSchema,
  WorkerResultEnvelopeSchema,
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

interface VariantJsonSchema {
  properties: {
    action?: { const: string };
    status?: { const: string };
  };
  required: readonly string[];
}

interface EnvelopeJsonSchema<Property extends string> {
  type: string;
  required: readonly string[];
  properties: {
    [Key in Property]: {
      anyOf: readonly VariantJsonSchema[];
    };
  };
}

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

function expectKeywordAbsent(schema: unknown, keyword: string): void {
  if (Array.isArray(schema)) {
    for (const item of schema) {
      expectKeywordAbsent(item, keyword);
    }
    return;
  }

  if (schema === null || typeof schema !== "object") {
    return;
  }

  const object = schema as Record<string, unknown>;
  expect(object).not.toHaveProperty(keyword);
  for (const value of Object.values(object)) {
    expectKeywordAbsent(value, keyword);
  }
}

function expectConstPropertiesToDeclareType(schema: unknown): void {
  if (Array.isArray(schema)) {
    for (const item of schema) expectConstPropertiesToDeclareType(item);
    return;
  }
  if (schema === null || typeof schema !== "object") return;

  const object = schema as Record<string, unknown>;
  if ("const" in object) {
    expect(object.type).toBe("string");
  }
  for (const value of Object.values(object)) {
    expectConstPropertiesToDeclareType(value);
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
  it("envelopes decision variants under one required root property", () => {
    const schema =
      DecisionJsonSchema as unknown as EnvelopeJsonSchema<"decision">;

    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["decision"]);
    expect(Object.keys(schema.properties)).toEqual(["decision"]);
    expect(schema.properties.decision.anyOf).toHaveLength(3);
    expect(
      schema.properties.decision.anyOf.map(
        (variant) => variant.properties.action?.const,
      ),
    ).toEqual(["respond", "ask_user", "delegate"]);
    expectObjectsToBeStrict(DecisionJsonSchema);
    expectConstPropertiesToDeclareType(DecisionJsonSchema);
    expectKeywordAbsent(DecisionJsonSchema, "oneOf");
    expectKeywordAbsent(DecisionJsonSchema, "$ref");
  });

  it("envelopes worker variants under one required root property", () => {
    const schema =
      WorkerResultJsonSchema as unknown as EnvelopeJsonSchema<"result">;

    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["result"]);
    expect(Object.keys(schema.properties)).toEqual(["result"]);
    expect(schema.properties.result.anyOf).toHaveLength(3);
    expect(
      schema.properties.result.anyOf.map(
        (variant) => variant.properties.status?.const,
      ),
    ).toEqual(["completed", "failed", "needs_input"]);
    expect(
      schema.properties.result.anyOf[2]?.required,
    ).toContain("question");
    expect(
      schema.properties.result.anyOf[0]?.required,
    ).not.toContain("question");
    expectObjectsToBeStrict(WorkerResultJsonSchema);
    expectConstPropertiesToDeclareType(WorkerResultJsonSchema);
    expectKeywordAbsent(WorkerResultJsonSchema, "oneOf");
    expectKeywordAbsent(WorkerResultJsonSchema, "$ref");
  });
});

describe("Zod and JSON Schema parity", () => {
  const ajv = new Ajv({ allErrors: true });
  const validateDecision = ajv.compile(DecisionJsonSchema);
  const validateWorkerResult = ajv.compile(WorkerResultJsonSchema);

  const validDecisionEnvelopes: unknown[] = [
    {
      decision: {
        action: "respond",
        response: "Hello",
      },
    },
    {
      decision: {
        action: "ask_user",
        question: "Which output format should I use?",
        reason: "The requirement is ambiguous.",
      },
    },
    {
      decision: {
        action: "delegate",
        response: "I will delegate this bounded change.",
        taskBrief,
      },
    },
  ];

  const invalidDecisionEnvelopes: unknown[] = [
    {},
    {
      decision: {
        action: "respond",
      },
    },
    {
      decision: {
        action: "respond",
        response: "",
      },
    },
    {
      decision: {
        action: "ask_user",
        question: "Which output format should I use?",
        reason: "",
      },
    },
    {
      decision: {
        action: "respond",
        response: "Hello",
        extra: true,
      },
    },
    {
      decision: {
        action: "delegate",
        response: "Delegate",
        taskBrief: {
          ...taskBrief,
          title: "",
        },
      },
    },
    {
      decision: {
        action: "delegate",
        response: "Delegate",
        taskBrief: {
          ...taskBrief,
          goal: "",
        },
      },
    },
    {
      decision: {
        action: "delegate",
        response: "Delegate",
        taskBrief: {
          ...taskBrief,
          acceptanceCriteria: [],
        },
      },
    },
    {
      decision: {
        action: "delegate",
        response: "Delegate",
        taskBrief: {
          ...taskBrief,
          extra: true,
        },
      },
    },
    {
      decision: {
        action: "respond",
        response: "Hello",
      },
      extra: true,
    },
  ];

  const validWorkerResultEnvelopes: unknown[] = [
    {
      result: {
        status: "completed",
        ...commonWorkerResult,
      },
    },
    {
      result: {
        status: "failed",
        ...commonWorkerResult,
      },
    },
    {
      result: {
        status: "needs_input",
        ...commonWorkerResult,
        question: "Which database should I target?",
      },
    },
  ];

  const invalidWorkerResultEnvelopes: unknown[] = [
    {},
    {
      result: {
        status: "completed",
      },
    },
    {
      result: {
        status: "completed",
        ...commonWorkerResult,
        extra: true,
      },
    },
    {
      result: {
        status: "completed",
        ...commonWorkerResult,
        verification: [
          {
            ...commonWorkerResult.verification[0],
            extra: true,
          },
        ],
      },
    },
    {
      result: {
        status: "needs_input",
        ...commonWorkerResult,
      },
    },
    {
      result: {
        status: "needs_input",
        ...commonWorkerResult,
        question: "",
      },
    },
    {
      result: {
        status: "completed",
        ...commonWorkerResult,
      },
      extra: true,
    },
  ];

  it("compiles both wire schemas in Ajv", () => {
    expect(validateDecision.schema).toBe(DecisionJsonSchema);
    expect(validateWorkerResult.schema).toBe(WorkerResultJsonSchema);
  });

  it.each(validDecisionEnvelopes)(
    "accepts a valid decision fixture in both validators",
    (fixture) => {
      expect(DecisionEnvelopeSchema.safeParse(fixture).success).toBe(true);
      expect(validateDecision(fixture)).toBe(true);
    },
  );

  it.each(invalidDecisionEnvelopes)(
    "rejects an invalid decision fixture in both validators",
    (fixture) => {
      expect(DecisionEnvelopeSchema.safeParse(fixture).success).toBe(false);
      expect(validateDecision(fixture)).toBe(false);
    },
  );

  it.each(validWorkerResultEnvelopes)(
    "accepts a valid worker result fixture in both validators",
    (fixture) => {
      expect(WorkerResultEnvelopeSchema.safeParse(fixture).success).toBe(true);
      expect(validateWorkerResult(fixture)).toBe(true);
    },
  );

  it.each(invalidWorkerResultEnvelopes)(
    "rejects an invalid worker result fixture in both validators",
    (fixture) => {
      expect(WorkerResultEnvelopeSchema.safeParse(fixture).success).toBe(false);
      expect(validateWorkerResult(fixture)).toBe(false);
    },
  );
});
