import { z } from "zod";

const NonEmptyStringSchema = z.string().min(1);

export const TaskBriefSchema = z.strictObject({
  title: NonEmptyStringSchema,
  goal: NonEmptyStringSchema,
  context: z.array(z.string()),
  constraints: z.array(z.string()),
  acceptanceCriteria: z.array(z.string()).min(1),
  verificationCommands: z.array(z.string()),
  riskLevel: z.enum(["low", "medium", "high"]),
});

const RespondDecisionSchema = z.strictObject({
  action: z.literal("respond"),
  response: NonEmptyStringSchema,
});

const AskUserDecisionSchema = z.strictObject({
  action: z.literal("ask_user"),
  question: NonEmptyStringSchema,
  reason: NonEmptyStringSchema,
});

const DelegateDecisionSchema = z.strictObject({
  action: z.literal("delegate"),
  response: NonEmptyStringSchema,
  taskBrief: TaskBriefSchema,
});

export const DecisionSchema = z.discriminatedUnion("action", [
  RespondDecisionSchema,
  AskUserDecisionSchema,
  DelegateDecisionSchema,
]);

export const VerificationResultSchema = z.strictObject({
  command: z.string(),
  passed: z.boolean(),
  output: z.string(),
});

const CommonWorkerResultShape = {
  summary: z.string(),
  changedFiles: z.array(z.string()),
  verification: z.array(VerificationResultSchema),
  risks: z.array(z.string()),
};

const CompletedWorkerResultSchema = z.strictObject({
  status: z.literal("completed"),
  ...CommonWorkerResultShape,
});

const FailedWorkerResultSchema = z.strictObject({
  status: z.literal("failed"),
  ...CommonWorkerResultShape,
});

const NeedsInputWorkerResultSchema = z.strictObject({
  status: z.literal("needs_input"),
  ...CommonWorkerResultShape,
  question: NonEmptyStringSchema,
});

export const WorkerResultSchema = z.discriminatedUnion("status", [
  CompletedWorkerResultSchema,
  FailedWorkerResultSchema,
  NeedsInputWorkerResultSchema,
]);

export const DecisionEnvelopeSchema = z.strictObject({
  decision: DecisionSchema,
});

export const WorkerResultEnvelopeSchema = z.strictObject({
  result: WorkerResultSchema,
});

export type TaskBrief = z.infer<typeof TaskBriefSchema>;
export type Decision = z.infer<typeof DecisionSchema>;
export type VerificationResult = z.infer<typeof VerificationResultSchema>;
export type WorkerResult = z.infer<typeof WorkerResultSchema>;
export type DecisionEnvelope = z.infer<typeof DecisionEnvelopeSchema>;
export type WorkerResultEnvelope = z.infer<typeof WorkerResultEnvelopeSchema>;

const stringSchema = {
  type: "string",
} as const;

const nonEmptyStringSchema = {
  type: "string",
  minLength: 1,
} as const;

const stringArraySchema = {
  type: "array",
  items: stringSchema,
} as const;

const taskBriefJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: nonEmptyStringSchema,
    goal: nonEmptyStringSchema,
    context: stringArraySchema,
    constraints: stringArraySchema,
    acceptanceCriteria: {
      type: "array",
      items: stringSchema,
      minItems: 1,
    },
    verificationCommands: stringArraySchema,
    riskLevel: {
      type: "string",
      enum: ["low", "medium", "high"],
    },
  },
  required: [
    "title",
    "goal",
    "context",
    "constraints",
    "acceptanceCriteria",
    "verificationCommands",
    "riskLevel",
  ],
} as const;

export const DecisionJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    decision: {
      anyOf: [
        {
          type: "object",
          additionalProperties: false,
          properties: {
            action: {
              type: "string",
              const: "respond",
            },
            response: nonEmptyStringSchema,
          },
          required: ["action", "response"],
        },
        {
          type: "object",
          additionalProperties: false,
          properties: {
            action: {
              type: "string",
              const: "ask_user",
            },
            question: nonEmptyStringSchema,
            reason: nonEmptyStringSchema,
          },
          required: ["action", "question", "reason"],
        },
        {
          type: "object",
          additionalProperties: false,
          properties: {
            action: {
              type: "string",
              const: "delegate",
            },
            response: nonEmptyStringSchema,
            taskBrief: taskBriefJsonSchema,
          },
          required: ["action", "response", "taskBrief"],
        },
      ],
    },
  },
  required: ["decision"],
} as const;

const verificationResultJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    command: stringSchema,
    passed: {
      type: "boolean",
    },
    output: stringSchema,
  },
  required: ["command", "passed", "output"],
} as const;

const commonWorkerResultJsonProperties = {
  summary: stringSchema,
  changedFiles: stringArraySchema,
  verification: {
    type: "array",
    items: verificationResultJsonSchema,
  },
  risks: stringArraySchema,
} as const;

const commonWorkerResultRequired = [
  "status",
  "summary",
  "changedFiles",
  "verification",
  "risks",
] as const;

export const WorkerResultJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    result: {
      anyOf: [
        {
          type: "object",
          additionalProperties: false,
          properties: {
            status: {
              type: "string",
              const: "completed",
            },
            ...commonWorkerResultJsonProperties,
          },
          required: commonWorkerResultRequired,
        },
        {
          type: "object",
          additionalProperties: false,
          properties: {
            status: {
              type: "string",
              const: "failed",
            },
            ...commonWorkerResultJsonProperties,
          },
          required: commonWorkerResultRequired,
        },
        {
          type: "object",
          additionalProperties: false,
          properties: {
            status: {
              type: "string",
              const: "needs_input",
            },
            ...commonWorkerResultJsonProperties,
            question: nonEmptyStringSchema,
          },
          required: [...commonWorkerResultRequired, "question"],
        },
      ],
    },
  },
  required: ["result"],
} as const;
