/** Client-safe constants shared by the report dialog, the report server functions, and admin. */

export type ReportSubjectType = "listing" | "review";

export const REPORT_DETAILS_MAX_LENGTH = 2000;

type ReasonCopy = { label: string; description: string };

const REASON_COPY = {
  spam: {
    label: "Spam",
    description: "Promotional, duplicate, or fake.",
  },
  harassment: {
    label: "Harassment or hate",
    description: "Targets or demeans a person or group.",
  },
  inappropriate: {
    label: "Inappropriate content",
    description: "Sexual, violent, or otherwise unsuitable for AT Store.",
  },
  misleading: {
    label: "Misleading or impersonation",
    description: "Pretends to be someone else or makes false claims.",
  },
  broken: {
    label: "Broken or abandoned",
    description: "The app no longer works or its links are dead.",
  },
  off_topic: {
    label: "Off-topic",
    description: "Isn't about this app.",
  },
  other: { label: "Something else", description: "Tell us more below." },
} as const satisfies Record<string, ReasonCopy>;

export type ReportReason = keyof typeof REASON_COPY;

export const REPORT_REASONS = Object.keys(REASON_COPY) as [
  ReportReason,
  ...Array<ReportReason>,
];

/** The reasons offered in the report dialog, in display order. */
export const REPORT_REASONS_BY_SUBJECT: Record<
  ReportSubjectType,
  ReadonlyArray<ReportReason>
> = {
  listing: [
    "spam",
    "misleading",
    "inappropriate",
    "harassment",
    "broken",
    "other",
  ],
  review: [
    "spam",
    "harassment",
    "inappropriate",
    "off_topic",
    "misleading",
    "other",
  ],
};

export function reportReasonCopy(reason: ReportReason): ReasonCopy {
  return REASON_COPY[reason];
}

export function reportReasonLabel(reason: string): string {
  return reason in REASON_COPY
    ? REASON_COPY[reason as ReportReason].label
    : reason;
}
