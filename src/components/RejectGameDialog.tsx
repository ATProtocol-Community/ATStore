import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "../design-system/button";
import {
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
} from "../design-system/dialog";
import { TextArea } from "../design-system/text-area";
import { SmallBody } from "../design-system/typography";
import { adminApi } from "../integrations/tanstack-query/api-admin.functions";

const KIND_COPY = {
  game: {
    noun: "game",
    source: "atmosphere.games record",
    browse: "/games",
  },
  community: {
    noun: "app",
    source: "community.lexicon.app record",
    browse: "/apps",
  },
} as const;

/**
 * Admin-only takedown for a live listing built from someone else's record (a game from
 * atmosphere.games, or an app from its community.lexicon.app record). Those listings have no edit
 * page, so this is the moderation path once they've left the pending queue. The listing returns
 * to the queue as "resubmitted" when its record changes.
 */
export function RejectGameDialog({
  listingId,
  listingName,
  kind = "game",
}: {
  listingId: string;
  listingName: string;
  kind?: keyof typeof KIND_COPY;
}) {
  const copy = KIND_COPY[kind];
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState("");
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const rejectMutation = useMutation({
    mutationFn: async () =>
      adminApi.setListingVerification({
        data: { listingId, status: "rejected", notes: reason.trim() },
      }),
    onSuccess: async () => {
      setIsOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["storeListings"] });
      await queryClient.invalidateQueries({ queryKey: ["admin"] });
      // The listing is no longer public, so its page would 404.
      await navigate({ to: copy.browse });
    },
  });

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      trigger={
        <Button variant="critical-outline" size="sm">
          Reject {copy.noun}
        </Button>
      }
    >
      <DialogHeader>Reject {listingName}?</DialogHeader>
      <DialogDescription>
        The {copy.noun} is hidden from AT Store. It comes back to the pending
        queue if the developer updates their {copy.source}.
      </DialogDescription>
      <DialogBody>
        <TextArea
          label="Rejection reason"
          placeholder="Explain why — required to reject."
          rows={3}
          value={reason}
          onChange={setReason}
        />
        {rejectMutation.isError ? (
          <SmallBody variant="critical">
            {rejectMutation.error instanceof Error
              ? rejectMutation.error.message
              : `Couldn't reject this ${copy.noun}.`}
          </SmallBody>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button slot="close" variant="secondary">
          Cancel
        </Button>
        <Button
          variant="critical"
          isPending={rejectMutation.isPending}
          isDisabled={reason.trim().length === 0 || rejectMutation.isPending}
          onPress={() => rejectMutation.mutate()}
        >
          Reject
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
