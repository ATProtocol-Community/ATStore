import type { DirectoryListingCard } from "../integrations/tanstack-query/api-directory-listings.functions";

export function getListingsForCategoryBranch(
  categoryId: string,
  listings: Array<DirectoryListingCard>,
): Array<DirectoryListingCard> {
  return listings.filter((listing) => {
    const slugs = listing.categorySlugs?.length
      ? listing.categorySlugs
      : listing.categorySlug
        ? [listing.categorySlug]
        : [];
    if (slugs.length === 0) {
      return false;
    }

    return slugs.some(
      (slug) => slug === categoryId || slug.startsWith(`${categoryId}/`),
    );
  });
}

export function formatEcosystemListingCount(count: number): string {
  return `${count} ${count === 1 ? "listing" : "listings"}`;
}
