import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type {
  MarketingArtifactFieldDefinition,
  MarketingArtifactFieldValueDefinition,
} from "./workflowCatalog.ts";

const strict = <S extends Schema.Top>(schema: S) =>
  schema.annotate({ parseOptions: { errors: "all", onExcessProperty: "error" } });

const TrimmedText = (maximum: number) =>
  Schema.String.check(Schema.isTrimmed(), Schema.isNonEmpty(), Schema.isMaxLength(maximum));
const StableKey = TrimmedText(200).check(
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9._/-]{0,198}[a-z0-9])?$/u),
);
const FiniteNumber = Schema.Number.check(Schema.isFinite());
const NonNegativeNumber = FiniteNumber.check(Schema.isGreaterThanOrEqualTo(0));

const supportedCurrencyCodes = new Set(Intl.supportedValuesOf("currency"));
const CurrencyCode = Schema.String.check(
  Schema.isPattern(/^[A-Z]{3}$/u),
  Schema.makeFilter((value) =>
    supportedCurrencyCodes.has(value) ? undefined : "Expected an active ISO 4217 currency code.",
  ),
);

const isIsoCalendarDate = (value: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= days[month - 1]!;
};

const IsoCalendarDate = Schema.String.check(
  Schema.makeFilter((value) =>
    isIsoCalendarDate(value) ? undefined : "Expected a real ISO calendar date.",
  ),
);

const TextValue = strict(
  Schema.Struct({ kind: Schema.Literal("text"), value: TrimmedText(4_000) }),
);
const NumberValue = strict(
  Schema.Struct({
    kind: Schema.Literal("number"),
    value: FiniteNumber,
    unit: Schema.optionalKey(TrimmedText(40)),
  }),
);
const MoneyValue = strict(
  Schema.Struct({ kind: Schema.Literal("money"), amount: FiniteNumber, currency: CurrencyCode }),
);
const PercentageValue = strict(
  Schema.Struct({
    kind: Schema.Literal("percentage"),
    value: FiniteNumber.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
    scale: Schema.Literal("0-to-100"),
  }),
);
const EnumValue = strict(
  Schema.Struct({
    kind: Schema.Literal("enum"),
    enumerationKey: StableKey,
    value: StableKey,
  }),
);
const DateValue = strict(Schema.Struct({ kind: Schema.Literal("date"), value: IsoCalendarDate }));
const DurationValue = strict(
  Schema.Struct({
    kind: Schema.Literal("duration"),
    value: NonNegativeNumber,
    unit: Schema.Literals(["days", "weeks", "months", "quarters"]),
  }),
);

export const MarketingArtifactTypedValue = Schema.Union([
  TextValue,
  NumberValue,
  MoneyValue,
  PercentageValue,
  EnumValue,
  DateValue,
  DurationValue,
]).annotate({ parseOptions: { errors: "all", onExcessProperty: "error" } });
export type MarketingArtifactTypedValue = typeof MarketingArtifactTypedValue.Type;

export interface MarketingArtifactFieldValueIssue {
  readonly code:
    | "typed-value-envelope-invalid"
    | "typed-value-kind-mismatch"
    | "typed-value-out-of-bounds"
    | "enum-key-mismatch"
    | "enum-value-unregistered";
  readonly message: string;
}

const decodeTypedValue = Schema.decodeUnknownOption(MarketingArtifactTypedValue, {
  onExcessProperty: "error",
});

export type ValidateMarketingArtifactFieldValueResult =
  | { readonly valid: true; readonly value: MarketingArtifactTypedValue }
  | { readonly valid: false; readonly issues: ReadonlyArray<MarketingArtifactFieldValueIssue> };

const numericBoundsAreMet = (
  value: number,
  definition: Extract<MarketingArtifactFieldValueDefinition, { readonly kind: "number" }>,
): boolean =>
  (definition.minimum === undefined || value >= definition.minimum) &&
  (definition.maximum === undefined || value <= definition.maximum) &&
  (!definition.integer || Number.isInteger(value));

export const validateMarketingArtifactFieldValue = (
  profileKey: string,
  field: MarketingArtifactFieldDefinition,
  input: unknown,
): ValidateMarketingArtifactFieldValueResult => {
  const decoded = decodeTypedValue(input);
  if (Option.isNone(decoded)) {
    return {
      valid: false,
      issues: [
        {
          code: "typed-value-envelope-invalid",
          message: "The field value is not one of the strict versioned Marketing value shapes.",
        },
      ],
    };
  }
  const value = decoded.value;
  if (value.kind !== field.value.kind) {
    return {
      valid: false,
      issues: [
        {
          code: "typed-value-kind-mismatch",
          message: `Expected ${field.value.kind}; received ${value.kind}.`,
        },
      ],
    };
  }
  if (
    field.value.kind === "number" &&
    value.kind === "number" &&
    !numericBoundsAreMet(value.value, field.value)
  ) {
    return {
      valid: false,
      issues: [
        { code: "typed-value-out-of-bounds", message: "The number is outside profile bounds." },
      ],
    };
  }
  if (field.value.kind === "enum" && value.kind === "enum") {
    const enumerationKey = `${profileKey}/${field.key}`;
    const issues: MarketingArtifactFieldValueIssue[] = [];
    if (value.enumerationKey !== enumerationKey) {
      issues.push({
        code: "enum-key-mismatch",
        message: `Expected enum registration ${enumerationKey}.`,
      });
    }
    if (!field.value.values.includes(value.value)) {
      issues.push({
        code: "enum-value-unregistered",
        message: `The enum value ${value.value} is not registered for ${enumerationKey}.`,
      });
    }
    if (issues.length > 0) return { valid: false, issues };
  }
  return { valid: true, value };
};

export const MarketingArtifactExtensionRecord = strict(
  Schema.Struct({
    key: StableKey,
    title: TrimmedText(500),
    fields: Schema.Record(StableKey, MarketingArtifactTypedValue),
    evidenceClaimKeys: Schema.Array(StableKey).check(Schema.isMaxLength(64)),
    assumptionKeys: Schema.Array(StableKey).check(Schema.isMaxLength(64)),
  }),
);
export type MarketingArtifactExtensionRecord = typeof MarketingArtifactExtensionRecord.Type;

const FamilyKey = StableKey;
const EvidenceKeys = Schema.Array(StableKey).check(Schema.isMaxLength(64));

export const MarketingDocumentBriefPayload = strict(
  Schema.Struct({
    family: Schema.Literal("document-brief"),
    formatVersion: Schema.Literal(1),
    executiveSummary: TrimmedText(8_000),
    sections: Schema.Array(
      strict(
        Schema.Struct({
          key: FamilyKey,
          heading: TrimmedText(500),
          body: TrimmedText(12_000),
          evidenceClaimKeys: EvidenceKeys,
          decisionKeys: Schema.Array(StableKey).check(Schema.isMaxLength(32)),
        }),
      ),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  }),
);

const ScoreBand = Schema.Literals(["met", "at-risk", "not-met", "unknown"]);
export const MarketingScorecardPayload = strict(
  Schema.Struct({
    family: Schema.Literal("scorecard"),
    formatVersion: Schema.Literal(1),
    dimensions: Schema.Array(
      strict(
        Schema.Struct({
          key: FamilyKey,
          label: TrimmedText(500),
          description: TrimmedText(4_000),
          score: Schema.optionalKey(
            strict(
              Schema.Struct({
                value: FiniteNumber,
                minimum: FiniteNumber,
                maximum: FiniteNumber,
              }).check(
                Schema.makeFilter(({ minimum, maximum, value }) =>
                  minimum < maximum && value >= minimum && value <= maximum
                    ? undefined
                    : "Score must be inside a non-empty scale.",
                ),
              ),
            ),
          ),
          band: ScoreBand,
          evidenceClaimKeys: EvidenceKeys,
          nextActionKeys: Schema.Array(StableKey).check(Schema.isMaxLength(32)),
        }),
      ),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(128)),
    calculationKeys: Schema.Array(StableKey).check(Schema.isMaxLength(64)),
    decisionRuleKeys: Schema.Array(StableKey).check(Schema.isMaxLength(64)),
  }),
);

export const MarketingDashboardPayload = strict(
  Schema.Struct({
    family: Schema.Literal("dashboard"),
    formatVersion: Schema.Literal(1),
    metrics: Schema.Array(
      strict(
        Schema.Struct({
          key: FamilyKey,
          label: TrimmedText(500),
          definition: TrimmedText(4_000),
          value: Schema.optionalKey(MarketingArtifactTypedValue),
          baseline: Schema.optionalKey(MarketingArtifactTypedValue),
          target: Schema.optionalKey(MarketingArtifactTypedValue),
          periodStart: Schema.optionalKey(IsoCalendarDate),
          periodEnd: Schema.optionalKey(IsoCalendarDate),
          evidenceClaimKeys: EvidenceKeys,
          decisionUse: TrimmedText(2_000),
        }).check(
          Schema.makeFilter(({ periodStart, periodEnd }) =>
            periodStart === undefined || periodEnd === undefined || periodStart <= periodEnd
              ? undefined
              : "Metric period start must not follow its end.",
          ),
        ),
      ),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(256)),
    calculationKeys: Schema.Array(StableKey).check(Schema.isMaxLength(64)),
    insights: Schema.Array(
      strict(
        Schema.Struct({
          key: StableKey,
          statement: TrimmedText(4_000),
          metricKeys: Schema.Array(StableKey).check(Schema.isMinLength(1), Schema.isMaxLength(32)),
          evidenceClaimKeys: EvidenceKeys,
        }),
      ),
    ).check(Schema.isMaxLength(64)),
  }),
);

export const MarketingTableMatrixPayload = strict(
  Schema.Struct({
    family: Schema.Literal("table-matrix"),
    formatVersion: Schema.Literal(1),
    rowKeys: Schema.Array(StableKey).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    scoreKeys: Schema.Array(StableKey).check(Schema.isMaxLength(128)),
    calculationKeys: Schema.Array(StableKey).check(Schema.isMaxLength(64)),
    ranking: Schema.optionalKey(
      strict(
        Schema.Struct({
          scoreKeyByRowKey: Schema.Record(StableKey, StableKey),
          direction: Schema.Literals(["ascending", "descending"]),
          tiePolicy: Schema.Literals(["show-tie", "human-decision"]),
        }),
      ),
    ),
  }),
);

export const MarketingCanvasPayload = strict(
  Schema.Struct({
    family: Schema.Literal("canvas"),
    formatVersion: Schema.Literal(1),
    zones: Schema.Array(
      strict(
        Schema.Struct({
          key: StableKey,
          label: TrimmedText(500),
          order: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
        }),
      ),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(64)),
    nodes: Schema.Array(
      strict(
        Schema.Struct({
          key: StableKey,
          zoneKey: StableKey,
          recordKey: StableKey,
          label: TrimmedText(500),
          evidenceClaimKeys: EvidenceKeys,
        }),
      ),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(256)),
    dependencyKeys: Schema.Array(StableKey).check(Schema.isMaxLength(256)),
  }),
);

const OwnerReference = strict(
  Schema.Struct({
    key: StableKey,
    label: TrimmedText(500),
    kind: Schema.Literals(["person", "team", "role", "auldric"]),
  }),
);

export const MarketingPlanPayload = strict(
  Schema.Struct({
    family: Schema.Literal("plan"),
    formatVersion: Schema.Literal(1),
    items: Schema.Array(
      strict(
        Schema.Struct({
          key: StableKey,
          parentKey: Schema.optionalKey(StableKey),
          recordKey: StableKey,
          label: TrimmedText(500),
          owner: Schema.optionalKey(OwnerReference),
          start: Schema.optionalKey(IsoCalendarDate),
          end: Schema.optionalKey(IsoCalendarDate),
          state: Schema.Literals(["not-started", "in-progress", "blocked", "complete"]),
          dependencyKeys: Schema.Array(StableKey).check(Schema.isMaxLength(64)),
          decisionRuleKeys: Schema.Array(StableKey).check(Schema.isMaxLength(64)),
        }).check(
          Schema.makeFilter(({ start, end }) =>
            start === undefined || end === undefined || start <= end
              ? undefined
              : "Plan item start must not follow its end.",
          ),
        ),
      ),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    milestones: Schema.Array(
      strict(
        Schema.Struct({
          key: StableKey,
          label: TrimmedText(500),
          due: IsoCalendarDate,
          itemKeys: Schema.Array(StableKey).check(Schema.isMinLength(1), Schema.isMaxLength(64)),
        }),
      ),
    ).check(Schema.isMaxLength(128)),
    decisionGateKeys: Schema.Array(StableKey).check(Schema.isMaxLength(64)),
  }),
);

export const MarketingPortfolioPayload = strict(
  Schema.Struct({
    family: Schema.Literal("portfolio"),
    formatVersion: Schema.Literal(1),
    cards: Schema.Array(
      strict(
        Schema.Struct({
          key: StableKey,
          recordKey: StableKey,
          itemType: StableKey,
          title: TrimmedText(500),
          summary: TrimmedText(4_000),
          dependencyKeys: Schema.Array(StableKey).check(Schema.isMaxLength(64)),
          evidenceClaimKeys: EvidenceKeys,
          contentState: Schema.Literals(["blocked", "partial", "ready"]),
        }),
      ),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    comparisonMetricKeys: Schema.Array(StableKey).check(Schema.isMaxLength(64)),
  }),
);

export const MarketingArtifactFamilyPayload = Schema.Union([
  MarketingDocumentBriefPayload,
  MarketingScorecardPayload,
  MarketingDashboardPayload,
  MarketingTableMatrixPayload,
  MarketingCanvasPayload,
  MarketingPlanPayload,
  MarketingPortfolioPayload,
]).annotate({ parseOptions: { errors: "all", onExcessProperty: "error" } });
export type MarketingArtifactFamilyPayload = typeof MarketingArtifactFamilyPayload.Type;

const decodeMarketingArtifactFamilyPayload = Schema.decodeUnknownOption(
  MarketingArtifactFamilyPayload,
  { onExcessProperty: "error" },
);

export const marketingArtifactFamilyPayloadMatches = (
  family: MarketingArtifactFamilyPayload["family"],
  input: unknown,
): input is MarketingArtifactFamilyPayload => {
  const decoded = decodeMarketingArtifactFamilyPayload(input);
  return Option.isSome(decoded) && decoded.value.family === family;
};
