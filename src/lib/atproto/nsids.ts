/** AT Store lexicon NSIDs (`fyi.atstore.*`). */
export const NSID = {
  authBasic: "fyi.atstore.authBasic",
  authThirdPartyReviews: "fyi.atstore.authThirdPartyReviews",
  authNotifications: "fyi.atstore.authNotifications",
  profile: "fyi.atstore.profile",
  listingDetail: "fyi.atstore.listing.detail",
  listingSidecar: "fyi.atstore.listing.sidecar",
  listingReview: "fyi.atstore.listing.review",
  listingReviewReply: "fyi.atstore.listing.reviewReply",
  listingFavorite: "fyi.atstore.listing.favorite",
  lexiconSchema: "com.atproto.lexicon.schema",
  directorySearchListings: "fyi.atstore.directory.searchListings",
  directoryGetListing: "fyi.atstore.directory.getListing",
  directoryGetListingAuth: "fyi.atstore.directory.getListingAuth",
  reviewsListForListing: "fyi.atstore.reviews.listForListing",
  serverDescribe: "fyi.atstore.server.describe",
  notificationsList: "fyi.atstore.notifications.list",
  notificationsGetUnreadCount: "fyi.atstore.notifications.getUnreadCount",
  notificationsMarkRead: "fyi.atstore.notifications.markRead",
} as const;

/** Stable strings for `/xrpc/:nsid` routing and docs. */
export const ATSTORE_XRPC_METHOD = {
  directorySearchListings: NSID.directorySearchListings,
  directoryGetListing: NSID.directoryGetListing,
  directoryGetListingAuth: NSID.directoryGetListingAuth,
  reviewsListForListing: NSID.reviewsListForListing,
  serverDescribe: NSID.serverDescribe,
  notificationsList: NSID.notificationsList,
  notificationsGetUnreadCount: NSID.notificationsGetUnreadCount,
  notificationsMarkRead: NSID.notificationsMarkRead,
} as const;

/** XRPC methods that act for a signed-in account (service auth required). */
export const ATSTORE_AUTHENTICATED_XRPC_METHODS: ReadonlyArray<string> = [
  NSID.notificationsList,
  NSID.notificationsGetUnreadCount,
  NSID.notificationsMarkRead,
];

/** Standard.site (product updates / permalinks). */
export const STANDARD_SITE_NSID = {
  document: "site.standard.document",
  publication: "site.standard.publication",
} as const;

/** Germ Network (encrypted DM declaration on actor repos). */
export const GERMNETWORK_NSID = {
  declaration: "com.germnetwork.declaration",
} as const;

/**
 * at.fund NSIDs — lexicons owned by https://github.com/andyschwab/at.fund.
 * ATStore mirrors these records read-only via the Tap consumer + on-demand backfill;
 * we never publish them ourselves, so they're absent from `atproto:publish-lexicons`.
 */
export const FUND_NSID = {
  actorDeclaration: "fund.at.actor.declaration",
  fundingContribute: "fund.at.funding.contribute",
  fundingChannel: "fund.at.funding.channel",
  fundingPlan: "fund.at.funding.plan",
  graphDependency: "fund.at.graph.dependency",
} as const;

/**
 * atmosphere.games NSIDs — lexicons owned by https://atmosphere.games
 * (source: tangled.org/atmosphere.games/lexicons). Game definitions are mirrored into
 * `store_listings` as `listing_type = 'game'`; favorites on game listings are written as
 * `games.atmosphere.fave` so they show up on atmosphere.games too. We never publish these
 * lexicons ourselves, so they're absent from `atproto:publish-lexicons`.
 */
export const GAMES_NSID = {
  define: "games.atmosphere.define",
  fave: "games.atmosphere.fave",
} as const;

/**
 * Lexicon Community app directory NSIDs (source: tangled.org/lexicon.community/lexicons).
 * Written next to `fyi.atstore.listing.detail` by `community-listing-records.ts`. We never publish
 * these lexicons ourselves, so they're absent from `atproto:publish-lexicons`.
 */
export const COMMUNITY_APP_NSID = {
  entry: "community.lexicon.app.entry",
  profile: "community.lexicon.app.profile",
} as const;

export const COLLECTION = {
  authBasic: NSID.authBasic,
  profile: NSID.profile,
  listingDetail: NSID.listingDetail,
  listingSidecar: NSID.listingSidecar,
  communityAppEntry: COMMUNITY_APP_NSID.entry,
  communityAppProfile: COMMUNITY_APP_NSID.profile,
  listingReview: NSID.listingReview,
  listingReviewReply: NSID.listingReviewReply,
  listingFavorite: NSID.listingFavorite,
  lexiconSchema: NSID.lexiconSchema,
  standardDocument: STANDARD_SITE_NSID.document,
  standardPublication: STANDARD_SITE_NSID.publication,
  germnetworkDeclaration: GERMNETWORK_NSID.declaration,
  fundActorDeclaration: FUND_NSID.actorDeclaration,
  fundFundingContribute: FUND_NSID.fundingContribute,
  fundFundingChannel: FUND_NSID.fundingChannel,
  fundFundingPlan: FUND_NSID.fundingPlan,
  fundGraphDependency: FUND_NSID.graphDependency,
  gameDefine: GAMES_NSID.define,
  gameFave: GAMES_NSID.fave,
} as const;
