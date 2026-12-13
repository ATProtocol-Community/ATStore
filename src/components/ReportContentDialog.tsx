import * as stylex from "@stylexjs/stylex";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import type { ReportReason, ReportSubjectType } from "../lib/content-reports";

import { Button } from "../design-system/button";
import {
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
} from "../design-system/dialog";
import { Flex } from "../design-system/flex";
import { Radio, RadioGroup } from "../design-system/radio";
import { TextArea } from "../design-system/text-area";
import { Body, SmallBody } from "../design-system/typography";
import { Text } from "../design-system/typography/text";
import { reportsApi } from "../integrations/tanstack-query/api-reports.functions";
import {
  REPORT_DETAILS_MAX_LENGTH,
  REPORT_REASONS_BY_SUBJECT,
  reportReasonCopy,
} from "../lib/content-reports";

const styles = stylex.create({
  option: {
    paddingBottom: 4,
    paddingTop: 4,
  },
  hiddenTrigger: {
    clip: "rect(0, 0, 0, 0)",
    position: "absolute",
    whiteSpace: "nowrap",
    height: 1,
    width: 1,
  },
});

export type ReportSubject =
  | { subjectType: "listing"; listingId: string }
  | { subjectType: "review"; listingId: string; reviewId: string };

const SUBJECT_NOUN: Record<ReportSubjectType, string> = {
  listing: "listing",
  review: "review",
};

/**
 * Lets a signed-in user flag a listing or a review for AT Store admins. Pass `trigger` to render
 * the dialog with its own button, or control it with `isOpen` / `onOpenChange` (e.g. from a menu).
 */
export function ReportContentDialog({
  subject,
  subjectName,
  trigger,
  isOpen: isOpenProp,
  onOpenChange,
}: {
  subject: ReportSubject;
  /** Shown in the heading — the listing name, or the review author. */
  subjectName: string;
  trigger?: React.ReactNode;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [isOpenState, setIsOpenState] = useState(false);
  const isOpen = isOpenProp ?? isOpenState;
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const noun = SUBJECT_NOUN[subject.subjectType];

  const submit = useMutation({
    mutationFn: async () => {
      if (reason == null) throw new Error("Choose a reason.");
      return reportsApi.submitContentReport({
        data: { subject, reason, details: details.trim() },
      });
    },
  });

  function setOpen(open: boolean) {
    if (!open) {
      // Start fresh next time.
      setReason(null);
      setDetails("");
      submit.reset();
    }
    setIsOpenState(open);
    onOpenChange?.(open);
  }

  const needsDetails = reason === "other";
  const canSubmit =
    reason != null &&
    (!needsDetails || details.trim().length > 0) &&
    !submit.isPending;

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={setOpen}
      trigger={
        trigger ?? (
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            {...stylex.props(styles.hiddenTrigger)}
          />
        )
      }
    >
      <DialogHeader>
        {submit.isSuccess ? "Thanks for the report" : `Report ${subjectName}`}
      </DialogHeader>
      {submit.isSuccess ? (
        <>
          <DialogBody>
            <Body>
              An AT Store admin will take a look. If this {noun} breaks the
              rules, it'll be removed from AT Store.
            </Body>
          </DialogBody>
          <DialogFooter>
            <Button slot="close" variant="secondary">
              Done
            </Button>
          </DialogFooter>
        </>
      ) : (
        <>
          <DialogBody>
            <Flex direction="column" gap="3xl">
              <SmallBody variant="secondary">
                Reports go to AT Store admins and aren't shared with the{" "}
                {subject.subjectType === "review" ? "reviewer" : "developer"}.
              </SmallBody>
              <RadioGroup
                label={`What's wrong with this ${noun}?`}
                value={reason}
                onChange={(value) => setReason(value as ReportReason)}
              >
                {REPORT_REASONS_BY_SUBJECT[subject.subjectType].map((r) => {
                  const copy = reportReasonCopy(r);
                  return (
                    <Radio key={r} value={r} style={styles.option}>
                      <Text size="sm" weight="semibold">
                        {copy.label}
                      </Text>
                      <Text size="xs" variant="secondary">
                        {copy.description}
                      </Text>
                    </Radio>
                  );
                })}
              </RadioGroup>
              <TextArea
                label={needsDetails ? "Details" : "Details (optional)"}
                placeholder="Anything that helps us understand the problem."
                rows={3}
                maxLength={REPORT_DETAILS_MAX_LENGTH}
                value={details}
                onChange={setDetails}
              />
              {submit.isError ? (
                <SmallBody variant="critical">
                  {submit.error instanceof Error
                    ? submit.error.message
                    : "Couldn't send the report."}
                </SmallBody>
              ) : null}
            </Flex>
          </DialogBody>
          <DialogFooter>
            <Button slot="close" variant="secondary">
              Cancel
            </Button>
            <Button
              variant="critical"
              isPending={submit.isPending}
              isDisabled={!canSubmit}
              onPress={() => submit.mutate()}
            >
              Send report
            </Button>
          </DialogFooter>
        </>
      )}
    </Dialog>
  );
}
