import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "../design-system/button";
import { reportsApi } from "../integrations/tanstack-query/api-reports.functions";

/** Admin-only: hide a review from AT Store, or restore one that was hidden. */
export function AdminReviewVisibilityButton({
  reviewId,
  isHidden,
}: {
  reviewId: string;
  isHidden: boolean;
}) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: async () =>
      reportsApi.setReviewHidden({ data: { reviewId, hidden: !isHidden } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin"] });
      await queryClient.invalidateQueries({ queryKey: ["storeListings"] });
    },
  });
  return (
    <Button
      variant={isHidden ? "secondary" : "critical-outline"}
      size="sm"
      isPending={toggle.isPending}
      isDisabled={toggle.isPending}
      onPress={() => toggle.mutate()}
    >
      {isHidden ? "Restore review" : "Hide review"}
    </Button>
  );
}
