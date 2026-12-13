export const lexicons = [
  {
    lexicon: 1,
    id: "fyi.atstore.authBasic",
    description: "Permission set for AT Store write access.",
    defs: {
      main: {
        type: "permission-set",
        title: "Full AT Store Access",
        detail:
          "Provides full access to AT Store profile, listings, reviews, and favorites.",
        permissions: [
          {
            type: "permission",
            resource: "repo",
            collection: [
              "fyi.atstore.profile",
              "fyi.atstore.listing.detail",
              "fyi.atstore.listing.sidecar",
              "fyi.atstore.listing.review",
              "fyi.atstore.listing.reviewReply",
              "fyi.atstore.listing.favorite",
            ],
            action: ["create", "update", "delete"],
          },
        ],
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.authNotifications",
    description:
      "OAuth permission bundle for third-party apps that read a user's AT Store notifications through service auth.",
    defs: {
      main: {
        type: "permission-set",
        title: "Read AT Store notifications",
        detail: "See your AT Store notifications and mark them read",
        permissions: [
          {
            type: "permission",
            resource: "rpc",
            lxm: [
              "fyi.atstore.notifications.list",
              "fyi.atstore.notifications.getUnreadCount",
              "fyi.atstore.notifications.markRead",
            ],
            inheritAud: true,
          },
        ],
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.authThirdPartyReviews",
    description:
      "OAuth permission bundle for third-party apps that publish AT Store profile self plus listing reviews on the user's repo; reads use public directory XRPC.",
    defs: {
      main: {
        type: "permission-set",
        title: "Submit AT Store reviews",
        detail: "Create reviews on AT Store listings",
        permissions: [
          {
            type: "permission",
            resource: "repo",
            collection: ["fyi.atstore.profile"],
            action: ["create"],
          },
          {
            type: "permission",
            resource: "repo",
            collection: ["fyi.atstore.listing.review"],
            action: ["create"],
          },
        ],
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.directory.getListing",
    defs: {
      listingCardGet: {
        type: "object",
        required: [
          "uri",
          "name",
          "tagline",
          "description",
          "category",
          "accent",
          "reviewCount",
          "priceLabel",
          "appTags",
          "categorySlugs",
          "iconUrl",
          "heroImageUrl",
          "categorySlug",
          "rating",
          "productAccountHandle",
        ],
        nullable: [
          "iconUrl",
          "heroImageUrl",
          "categorySlug",
          "rating",
          "productAccountHandle",
        ],
        properties: {
          uri: {
            type: "string",
            format: "at-uri",
            maxLength: 2560,
            description:
              "AT URI of the listing record: fyi.atstore.listing.detail for apps, games.atmosphere.define for games, or the app's community.lexicon.app.entry / community.lexicon.app.profile for apps listed from those. Use as the subject of fyi.atstore.listing.review. Lookups also accept a converted listing's community.lexicon.app record.",
          },
          name: {
            type: "string",
            maxLength: 640,
          },
          tagline: {
            type: "string",
            maxLength: 2000,
          },
          description: {
            type: "string",
            maxLength: 20000,
          },
          iconUrl: {
            type: "string",
            maxLength: 8192,
          },
          heroImageUrl: {
            type: "string",
            maxLength: 8192,
          },
          categorySlug: {
            type: "string",
            maxLength: 512,
          },
          categorySlugs: {
            type: "array",
            items: {
              type: "string",
              maxLength: 512,
            },
          },
          category: {
            type: "string",
            maxLength: 640,
          },
          accent: {
            type: "string",
            maxLength: 16,
            knownValues: ["blue", "pink", "purple", "green"],
          },
          rating: {
            type: "string",
            maxLength: 16,
          },
          reviewCount: {
            type: "integer",
          },
          priceLabel: {
            type: "string",
            maxLength: 32,
          },
          productAccountHandle: {
            type: "string",
            maxLength: 512,
          },
          listingType: {
            type: "string",
            maxLength: 32,
            knownValues: ["app", "game"],
            description:
              "app for AT Store listings; game when the listing is (or is linked to) a games.atmosphere.define record from atmosphere.games.",
          },
          appTags: {
            type: "array",
            items: {
              type: "string",
              maxLength: 256,
            },
          },
        },
      },
      listingLinkRow: {
        type: "object",
        required: ["uri"],
        properties: {
          label: {
            type: "string",
            maxLength: 640,
          },
          uri: {
            type: "string",
            maxLength: 2048,
          },
        },
      },
      listingTeamMemberRow: {
        type: "object",
        required: ["did"],
        properties: {
          did: {
            type: "string",
            format: "did",
          },
          role: {
            type: "string",
            maxLength: 640,
          },
        },
      },
      listingDetailResponse: {
        type: "object",
        required: [
          "listing",
          "isStoreManaged",
          "repoDid",
          "productAccountDid",
          "sourceTagline",
          "sourceFullDescription",
          "externalUrl",
          "sourceUrl",
          "createdAt",
          "updatedAt",
        ],
        nullable: [
          "repoDid",
          "productAccountDid",
          "sourceTagline",
          "sourceFullDescription",
          "externalUrl",
          "sourceUrl",
          "createdAt",
          "updatedAt",
        ],
        properties: {
          listing: {
            type: "ref",
            ref: "#listingCardGet",
          },
          isStoreManaged: {
            type: "boolean",
          },
          repoDid: {
            type: "string",
            maxLength: 2048,
          },
          productAccountDid: {
            type: "string",
            maxLength: 2048,
          },
          sourceTagline: {
            type: "string",
            maxLength: 20000,
          },
          sourceFullDescription: {
            type: "string",
            maxLength: 20000,
          },
          screenshots: {
            type: "array",
            items: {
              type: "string",
              maxLength: 4096,
            },
          },
          externalUrl: {
            type: "string",
            maxLength: 2048,
          },
          sourceUrl: {
            type: "string",
            maxLength: 8192,
          },
          createdAt: {
            type: "string",
            maxLength: 64,
          },
          updatedAt: {
            type: "string",
            maxLength: 64,
          },
          links: {
            type: "array",
            items: {
              type: "ref",
              ref: "#listingLinkRow",
            },
          },
          team: {
            type: "array",
            description: "People behind the listing, in display order.",
            items: {
              type: "ref",
              ref: "#listingTeamMemberRow",
            },
          },
        },
      },
      main: {
        type: "query",
        description:
          "Fetch one public verified listing. Provide exactly one of `uri` (the listing record's AT URI) or `externalUrl` (unique storefront URL); `externalUrl` uses the same matching rules as the former resolve endpoint.",
        parameters: {
          type: "params",
          properties: {
            uri: {
              type: "string",
              format: "at-uri",
              maxLength: 2560,
              description:
                "AT URI of the listing record: fyi.atstore.listing.detail for apps, games.atmosphere.define for games, or the app's community.lexicon.app.entry / community.lexicon.app.profile for apps listed from those. Use as the subject of fyi.atstore.listing.review. Lookups also accept a converted listing's community.lexicon.app record.",
            },
            externalUrl: {
              type: "string",
              maxLength: 2048,
              description:
                "Listing external_url / product URL as stored on the record; must match at most one public listing.",
            },
          },
        },
        output: {
          encoding: "application/json",
          schema: {
            type: "ref",
            ref: "#listingDetailResponse",
          },
        },
        errors: [
          {
            name: "ListingNotFound",
          },
          {
            name: "InvalidParams",
          },
          {
            name: "AmbiguousResolution",
          },
        ],
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.directory.getListingAuth",
    defs: {
      main: {
        type: "query",
        description:
          "How a public verified listing's app signs users in: its atproto OAuth client metadata URL (client_id) when known, and the scope that metadata publishes. Lets a PDS or client find the permissions an app asks for, e.g. to make a scoped app password, without probing the app's site itself.",
        parameters: {
          type: "params",
          required: ["uri"],
          properties: {
            uri: {
              type: "string",
              format: "at-uri",
              maxLength: 2560,
              description: "AT URI of the fyi.atstore.listing.detail record.",
            },
          },
        },
        output: {
          encoding: "application/json",
          schema: {
            type: "object",
            required: ["uri", "authMethod"],
            nullable: ["clientMetadataUrl", "scope", "checkedAt"],
            properties: {
              uri: {
                type: "string",
                format: "at-uri",
                maxLength: 2560,
              },
              authMethod: {
                type: "string",
                maxLength: 32,
                knownValues: [
                  "oauth",
                  "app_password",
                  "unsupported_mobile",
                  "unknown",
                ],
                description:
                  "oauth: signs in with atproto OAuth (see clientMetadataUrl). app_password: web sign-in with an app password. unsupported_mobile: native/mobile app only. unknown: not classified yet.",
              },
              clientMetadataUrl: {
                type: "string",
                format: "uri",
                maxLength: 2048,
                description:
                  "The app's OAuth client metadata URL (its client_id). Fetch it for the authoritative scope.",
              },
              scope: {
                type: "string",
                maxLength: 10000,
                description:
                  "The scope line from the app's client metadata as last probed. May be stale; clientMetadataUrl is authoritative.",
              },
              checkedAt: {
                type: "string",
                format: "datetime",
                maxLength: 64,
                description: "When this listing's sign-in was last probed.",
              },
            },
          },
        },
        errors: [
          {
            name: "InvalidParams",
          },
          {
            name: "ListingNotFound",
          },
        ],
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.directory.searchListings",
    defs: {
      listingCardSearch: {
        type: "object",
        required: [
          "uri",
          "name",
          "tagline",
          "description",
          "category",
          "accent",
          "reviewCount",
          "priceLabel",
          "appTags",
          "categorySlugs",
          "iconUrl",
          "heroImageUrl",
          "categorySlug",
          "rating",
          "productAccountHandle",
        ],
        nullable: [
          "iconUrl",
          "heroImageUrl",
          "categorySlug",
          "rating",
          "productAccountHandle",
        ],
        properties: {
          uri: {
            type: "string",
            format: "at-uri",
            maxLength: 2560,
            description:
              "AT URI of the listing record: fyi.atstore.listing.detail for apps, games.atmosphere.define for games, or the app's community.lexicon.app.entry / community.lexicon.app.profile for apps listed from those. Use as the subject of fyi.atstore.listing.review. Lookups also accept a converted listing's community.lexicon.app record.",
          },
          name: {
            type: "string",
            maxLength: 640,
          },
          tagline: {
            type: "string",
            maxLength: 2000,
          },
          description: {
            type: "string",
            maxLength: 20000,
          },
          iconUrl: {
            type: "string",
            maxLength: 8192,
          },
          heroImageUrl: {
            type: "string",
            maxLength: 8192,
          },
          categorySlug: {
            type: "string",
            maxLength: 512,
          },
          categorySlugs: {
            type: "array",
            items: {
              type: "string",
              maxLength: 512,
            },
          },
          category: {
            type: "string",
            maxLength: 640,
          },
          accent: {
            type: "string",
            maxLength: 16,
            knownValues: ["blue", "pink", "purple", "green"],
          },
          rating: {
            type: "string",
            maxLength: 16,
          },
          reviewCount: {
            type: "integer",
          },
          priceLabel: {
            type: "string",
            maxLength: 32,
          },
          productAccountHandle: {
            type: "string",
            maxLength: 512,
          },
          listingType: {
            type: "string",
            maxLength: 32,
            knownValues: ["app", "game"],
            description:
              "app for AT Store listings; game when the listing is (or is linked to) a games.atmosphere.define record from atmosphere.games.",
          },
          appTags: {
            type: "array",
            items: {
              type: "string",
              maxLength: 256,
            },
          },
        },
      },
      main: {
        type: "query",
        description:
          "Directory listing search and pagination (verified listings with a listing record AT URI only). Filters match the at-store /apps page: values within one filter are OR'd, different filters are AND'd.",
        parameters: {
          type: "params",
          properties: {
            q: {
              type: "string",
              maxLength: 512,
            },
            sort: {
              type: "string",
              maxLength: 24,
              default: "popular",
              enum: [
                "popular",
                "rating",
                "reviews",
                "favorites",
                "newest",
                "updated",
                "alphabetical",
              ],
              description:
                "popular = trending score; rating = average rating (unrated last); reviews = review count; favorites = favorite count; newest = created; updated = last updated; alphabetical = name.",
            },
            tag: {
              type: "array",
              maxLength: 20,
              items: {
                type: "string",
                maxLength: 256,
              },
              description:
                "App tags to match (any). Accepts the tag text from appTags or its slug, e.g. 'developer tool' or 'developer'.",
            },
            category: {
              type: "array",
              maxLength: 20,
              items: {
                type: "string",
                maxLength: 512,
              },
              description:
                "Category paths to match (any), including descendants, e.g. 'apps/bluesky' or 'apps/bluesky/client'. 'apps' matches top-level apps only.",
            },
            data: {
              type: "array",
              maxLength: 20,
              items: {
                type: "string",
                maxLength: 256,
              },
              description:
                "Lexicon producers whose records the listing reads or writes (any), as the first two NSID segments, e.g. 'app.bsky'.",
            },
            minRating: {
              type: "string",
              maxLength: 8,
              knownValues: ["3", "4", "4.5"],
              description:
                "Only listings with an average rating at or above this value.",
            },
            has: {
              type: "array",
              maxLength: 3,
              items: {
                type: "string",
                maxLength: 32,
                knownValues: ["spaces", "open-source", "donations", "official"],
              },
              description:
                "Required extras (all): spaces (OAuth client requests ATProto Spaces permissioned data), open-source (has a source link), donations (has a donate link), official (has a product account).",
            },
            limit: {
              type: "integer",
              minimum: 1,
              maximum: 100,
              default: 24,
            },
            cursor: {
              type: "string",
              maxLength: 512,
            },
          },
        },
        output: {
          encoding: "application/json",
          schema: {
            type: "object",
            required: ["listings"],
            properties: {
              cursor: {
                type: "string",
                maxLength: 512,
              },
              listings: {
                type: "array",
                items: {
                  type: "ref",
                  ref: "#listingCardSearch",
                },
              },
            },
          },
        },
        errors: [
          {
            name: "InvalidCursor",
          },
        ],
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.listing.detail",
    defs: {
      main: {
        type: "record",
        description:
          "Public protocol or app listing in the AT Store directory. Images are stored as repo blobs (Kitchen-style); the web app caches HTTPS URLs in Postgres separately.",
        key: "tid",
        record: {
          type: "object",
          required: [
            "slug",
            "name",
            "tagline",
            "externalUrl",
            "icon",
            "categorySlug",
            "createdAt",
            "updatedAt",
          ],
          properties: {
            slug: {
              type: "string",
              minLength: 1,
              maxLength: 512,
              description:
                "Stable URL slug; unique within the publishing account.",
            },
            name: {
              type: "string",
              maxLength: 640,
            },
            tagline: {
              type: "string",
              maxLength: 300,
            },
            description: {
              type: "string",
              maxLength: 20000,
            },
            externalUrl: {
              type: "string",
              format: "uri",
              maxLength: 2048,
              description: "Primary product or project URL.",
            },
            icon: {
              type: "blob",
              accept: [
                "image/png",
                "image/jpeg",
                "image/webp",
                "image/gif",
                "image/svg+xml",
              ],
              maxSize: 2000000,
              description:
                "Square / app icon (uploaded to repo via com.atproto.repo.uploadBlob).",
            },
            heroImage: {
              type: "blob",
              accept: [
                "image/png",
                "image/jpeg",
                "image/webp",
                "image/gif",
                "image/svg+xml",
              ],
              maxSize: 12000000,
              description: "Hero / cover image blob.",
            },
            screenshots: {
              type: "array",
              maxLength: 20,
              items: {
                type: "blob",
                accept: [
                  "image/png",
                  "image/jpeg",
                  "image/webp",
                  "image/gif",
                  "image/svg+xml",
                ],
                maxSize: 12000000,
              },
            },
            categorySlug: {
              type: "array",
              minLength: 1,
              maxLength: 32,
              items: {
                type: "string",
                maxLength: 256,
              },
              description:
                "Browse category keys (e.g. protocol/pds). First entry is the primary category for legacy surfaces.",
            },
            createdAt: {
              type: "string",
              format: "datetime",
            },
            updatedAt: {
              type: "string",
              format: "datetime",
            },
            appTags: {
              type: "array",
              maxLength: 64,
              items: {
                type: "string",
                maxLength: 96,
              },
            },
            productAccountDid: {
              type: "string",
              maxLength: 2048,
              description:
                "Bluesky DID for the product, app, or tool (not the AT Store publisher). Handle is resolved and stored in Postgres only.",
            },
            migratedFromAtUri: {
              type: "string",
              format: "at-uri",
              maxLength: 8192,
              description:
                "When this listing.detail record supersedes a prior record in another repo (e.g. moved from the AT Store publisher to a product owner PDS), the at:// URI of that prior fyi.atstore.listing.detail record.",
            },
            game: {
              type: "string",
              format: "at-uri",
              maxLength: 8192,
              description:
                "AT URI of a games.atmosphere.define record (atmosphere.games) describing this listing as a game. Merges the game's data, reviews, and favorites onto this listing.",
            },
            links: {
              type: "array",
              maxLength: 12,
              description:
                "Relevant links for the app, including app store pages, trust/compliance, support, and project resources.",
              items: {
                type: "ref",
                ref: "#link",
              },
            },
            team: {
              type: "array",
              maxLength: 24,
              description:
                "People behind the listing (developers, designers, and anyone else the owner wants to credit), in display order.",
              items: {
                type: "ref",
                ref: "#teamMember",
              },
            },
          },
        },
      },
      teamMember: {
        type: "object",
        required: ["did"],
        properties: {
          did: {
            type: "string",
            format: "did",
            description: "The team member's account.",
          },
          role: {
            type: "string",
            maxLength: 640,
            maxGraphemes: 64,
            description:
              "Free-form role on the team, e.g. 'Developer' or 'Design'.",
          },
        },
      },
      link: {
        type: "object",
        required: ["type", "url"],
        properties: {
          type: {
            type: "string",
            maxLength: 32,
            knownValues: [
              "appStore",
              "playStore",
              "privacy",
              "terms",
              "support",
              "contact",
              "docs",
              "blog",
              "changelog",
              "source",
              "status",
              "community",
              "donate",
              "license",
              "other",
            ],
            description:
              "The kind of link. 'appStore' and 'playStore' point at the Apple App Store and Google Play pages, and are shown as download buttons.",
          },
          url: {
            type: "string",
            format: "uri",
            maxLength: 2048,
            description: "The destination URL.",
          },
          label: {
            type: "string",
            maxLength: 100,
            maxGraphemes: 50,
            description:
              "Optional human-readable label, especially useful when type is 'other'.",
          },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.listing.favorite",
    defs: {
      main: {
        type: "record",
        description:
          "A user favorite for an AT Store app listing. Subject is the at:// URI of the listing's record: a fyi.atstore.listing.detail, or a community.lexicon.app.entry / community.lexicon.app.profile for apps listed from those. Games are favorited with games.atmosphere.fave instead, so the favorite is shared with atmosphere.games; AT Store counts both.",
        key: "any",
        record: {
          type: "object",
          required: ["subject", "createdAt"],
          properties: {
            subject: {
              type: "string",
              format: "at-uri",
              description:
                "AT URI of the listing record being favorited: a fyi.atstore.listing.detail, community.lexicon.app.entry or community.lexicon.app.profile (a games.atmosphere.define URI is also accepted for older game favorites).",
            },
            createdAt: {
              type: "string",
              format: "datetime",
            },
          },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.listing.review",
    defs: {
      main: {
        type: "record",
        description:
          "A user review of an AT Store directory listing. Subject is the at:// URI of the listing's record: a fyi.atstore.listing.detail for apps, a games.atmosphere.define for games listed from atmosphere.games, or a community.lexicon.app.entry / community.lexicon.app.profile for apps listed from those.",
        key: "tid",
        record: {
          type: "object",
          required: ["subject", "rating", "createdAt"],
          properties: {
            subject: {
              type: "string",
              format: "at-uri",
              description:
                "AT URI of the listing being reviewed: a fyi.atstore.listing.detail, games.atmosphere.define, community.lexicon.app.entry or community.lexicon.app.profile record.",
            },
            rating: {
              type: "integer",
              minimum: 1,
              maximum: 5,
              description: "Star rating 1–5.",
            },
            text: {
              type: "string",
              maxLength: 8000,
              description:
                "Optional written review; omit for a stars-only rating.",
            },
            createdAt: {
              type: "string",
              format: "datetime",
            },
          },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.listing.reviewReply",
    defs: {
      main: {
        type: "record",
        description:
          "A reply on a fyi.atstore.listing.review. Threads are linear (no per-reply parent). By convention, only the listing owner or the review author should post replies; the AT Store app drops replies from any other DID at ingest and at render. The PDS does not enforce this — other indexers MAY surface unauthorized replies if they choose.",
        key: "tid",
        record: {
          type: "object",
          required: ["subject", "text", "createdAt"],
          properties: {
            subject: {
              type: "string",
              format: "at-uri",
              description:
                "AT URI of the fyi.atstore.listing.review this reply belongs to.",
            },
            text: {
              type: "string",
              minLength: 1,
              maxLength: 8000,
            },
            createdAt: {
              type: "string",
              format: "datetime",
            },
          },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.listing.sidecar",
    defs: {
      main: {
        type: "record",
        description:
          "AT Store data for an app listing that the community.lexicon.app schemas do not hold. Published in the same repository and with the same record key as the record it extends: community.lexicon.app.profile when the key is 'self', otherwise community.lexicon.app.entry.",
        key: "any",
        record: {
          type: "object",
          required: ["slug", "categorySlug", "createdAt", "updatedAt"],
          properties: {
            slug: {
              type: "string",
              minLength: 1,
              maxLength: 512,
              description:
                "Stable URL slug; unique within the publishing account.",
            },
            categorySlug: {
              type: "array",
              minLength: 1,
              maxLength: 32,
              items: {
                type: "string",
                maxLength: 256,
              },
              description:
                "Browse category keys (e.g. protocol/pds). First entry is the primary category.",
            },
            team: {
              type: "array",
              maxLength: 24,
              description: "People behind the listing, in display order.",
              items: {
                type: "ref",
                ref: "#teamMember",
              },
            },
            game: {
              type: "string",
              format: "at-uri",
              maxLength: 8192,
              description:
                "AT URI of a games.atmosphere.define record describing this listing as a game.",
            },
            migratedFromAtUri: {
              type: "string",
              format: "at-uri",
              maxLength: 8192,
              description:
                "When the listing moved from another repository, the at:// URI of its earlier record there.",
            },
            createdAt: {
              type: "string",
              format: "datetime",
            },
            updatedAt: {
              type: "string",
              format: "datetime",
            },
          },
        },
      },
      teamMember: {
        type: "object",
        required: ["did"],
        properties: {
          did: {
            type: "string",
            format: "did",
            description: "The team member's account.",
          },
          role: {
            type: "string",
            maxLength: 640,
            maxGraphemes: 64,
            description:
              "Free-form role on the team, e.g. 'Developer' or 'Design'.",
          },
        },
      },
      linkRoleBlog: {
        type: "token",
        description:
          "Blog or news. For the role of a community.lexicon.app.defs#link.",
      },
      linkRoleCommunity: {
        type: "token",
        description:
          "Community space such as a chat or forum. For the role of a community.lexicon.app.defs#link.",
      },
      linkRoleDonate: {
        type: "token",
        description:
          "Donation or funding page. For the role of a community.lexicon.app.defs#link.",
      },
      linkRoleLicense: {
        type: "token",
        description:
          "License. For the role of a community.lexicon.app.defs#link.",
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.notifications.getUnreadCount",
    defs: {
      main: {
        type: "query",
        description:
          "Count the authenticated account's notifications created after seenAt (capped at 100). Requires service auth.",
        parameters: {
          type: "params",
          properties: {},
        },
        output: {
          encoding: "application/json",
          schema: {
            type: "object",
            required: ["count"],
            properties: {
              count: {
                type: "integer",
                minimum: 0,
                maximum: 100,
              },
              seenAt: {
                type: "string",
                format: "datetime",
              },
            },
          },
        },
        errors: [
          {
            name: "AuthenticationRequired",
          },
        ],
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.notifications.list",
    defs: {
      main: {
        type: "query",
        description:
          "List the authenticated account's AT Store notifications, newest first: reviews, favorites and review replies on listings they own, replies to their reviews, listing verification and rejection, and claim decisions. Requires service auth (proxy through the PDS with atproto-proxy, or send a com.atproto.server.getServiceAuth token with lxm set to this method).",
        parameters: {
          type: "params",
          properties: {
            limit: {
              type: "integer",
              minimum: 1,
              maximum: 100,
              default: 50,
            },
            cursor: {
              type: "string",
              maxLength: 512,
            },
          },
        },
        output: {
          encoding: "application/json",
          schema: {
            type: "object",
            required: ["notifications"],
            properties: {
              cursor: {
                type: "string",
                maxLength: 512,
              },
              notifications: {
                type: "array",
                items: {
                  type: "ref",
                  ref: "#notification",
                },
              },
              seenAt: {
                type: "string",
                format: "datetime",
                description:
                  "When the account last marked notifications read. Absent if never.",
              },
            },
          },
        },
        errors: [
          {
            name: "AuthenticationRequired",
          },
          {
            name: "InvalidCursor",
          },
        ],
      },
      notification: {
        type: "object",
        required: ["id", "reason", "createdAt", "isRead", "listing", "author"],
        properties: {
          id: {
            type: "string",
            maxLength: 128,
            description: "Stable identifier, unique across reasons.",
          },
          reason: {
            type: "string",
            maxLength: 128,
            description:
              "What happened. listing_review_reply_owner: a reply on a review of your listing. listing_review_reply_reviewer: a reply on your review. listing_review_reply_dual: both.",
            knownValues: [
              "listing_reviewed",
              "listing_liked",
              "listing_review_reply_owner",
              "listing_review_reply_reviewer",
              "listing_review_reply_dual",
              "listing_verified",
              "listing_rejected",
              "claim_approved",
              "claim_rejected",
            ],
          },
          createdAt: {
            type: "string",
            format: "datetime",
          },
          isRead: {
            type: "boolean",
            description: "True when createdAt is at or before seenAt.",
          },
          listing: {
            type: "ref",
            ref: "#listingRef",
          },
          author: {
            type: "ref",
            ref: "#actorRef",
            description:
              "Who caused the notification: the reviewer, favoriter or replier; the moderator for verification and rejection; the account itself for claim decisions.",
          },
          recordUri: {
            type: "string",
            format: "at-uri",
            description: "The review, favorite or review reply record.",
          },
          reviewUri: {
            type: "string",
            format: "at-uri",
            description: "For review replies: the review that was replied to.",
          },
          rating: {
            type: "integer",
            minimum: 1,
            maximum: 5,
            description: "For reviews: the star rating.",
          },
          text: {
            type: "string",
            maxLength: 8000,
            description: "Review text, reply excerpt, or rejection reason.",
          },
        },
      },
      listingRef: {
        type: "object",
        required: ["id", "name"],
        properties: {
          uri: {
            type: "string",
            format: "at-uri",
            description:
              "Listing record AT URI; pass to fyi.atstore.directory.getListing.",
          },
          id: {
            type: "string",
            maxLength: 64,
          },
          name: {
            type: "string",
            maxLength: 640,
          },
          slug: {
            type: "string",
            maxLength: 256,
          },
          iconUrl: {
            type: "string",
            format: "uri",
          },
          webUrl: {
            type: "string",
            format: "uri",
            description: "The listing's page on the AT Store website.",
          },
        },
      },
      actorRef: {
        type: "object",
        required: ["did"],
        properties: {
          did: {
            type: "string",
            format: "did",
          },
          handle: {
            type: "string",
            format: "handle",
          },
          displayName: {
            type: "string",
            maxLength: 640,
          },
          avatarUrl: {
            type: "string",
            format: "uri",
          },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.notifications.markRead",
    defs: {
      main: {
        type: "procedure",
        description:
          "Mark notifications created at or before seenAt as read for the authenticated account. Read state is shared with the AT Store website and other clients. Requires service auth.",
        input: {
          encoding: "application/json",
          schema: {
            type: "object",
            properties: {
              seenAt: {
                type: "string",
                format: "datetime",
                description:
                  "Defaults to now. Times in the future are clamped to now. Usually the createdAt of the newest notification shown.",
              },
            },
          },
        },
        output: {
          encoding: "application/json",
          schema: {
            type: "object",
            required: ["seenAt"],
            properties: {
              seenAt: {
                type: "string",
                format: "datetime",
              },
            },
          },
        },
        errors: [
          {
            name: "AuthenticationRequired",
          },
          {
            name: "InvalidRequest",
          },
        ],
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.profile",
    defs: {
      main: {
        type: "record",
        description:
          "AT Store app profile for discovery and TAP ingestion (Kitchen-style).",
        key: "literal:self",
        record: {
          type: "object",
          required: ["displayName"],
          properties: {
            displayName: {
              type: "string",
              maxLength: 640,
              description: "Human-readable name for the store / app.",
            },
            description: {
              type: "string",
              maxLength: 4000,
              description: "Longer description shown in directory surfaces.",
            },
            website: {
              type: "string",
              format: "uri",
              maxLength: 2048,
            },
          },
        },
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.reviews.listForListing",
    defs: {
      listingReviewView: {
        type: "object",
        required: [
          "id",
          "authorDid",
          "rating",
          "reviewCreatedAt",
          "replyCount",
          "canReply",
          "text",
          "authorDisplayName",
          "authorHandle",
          "authorAvatarUrl",
        ],
        nullable: [
          "text",
          "authorDisplayName",
          "authorHandle",
          "authorAvatarUrl",
        ],
        properties: {
          id: {
            type: "string",
            maxLength: 64,
          },
          authorDid: {
            type: "string",
            format: "did",
            maxLength: 2048,
          },
          rating: {
            type: "integer",
            minimum: 1,
            maximum: 5,
          },
          text: {
            type: "string",
            maxLength: 8000,
          },
          reviewCreatedAt: {
            type: "string",
            format: "datetime",
            maxLength: 64,
          },
          authorDisplayName: {
            type: "string",
            maxLength: 640,
          },
          authorHandle: {
            type: "string",
            maxLength: 512,
          },
          authorAvatarUrl: {
            type: "string",
            maxLength: 8192,
          },
          replyCount: {
            type: "integer",
          },
          canReply: {
            type: "boolean",
          },
        },
      },
      main: {
        type: "query",
        description:
          "List reviews for a directory listing (mirrored Tap data plus profile enrichment).",
        parameters: {
          type: "params",
          required: ["uri"],
          properties: {
            uri: {
              type: "string",
              format: "at-uri",
              maxLength: 2560,
              description:
                "AT URI of the listing record: fyi.atstore.listing.detail for apps, games.atmosphere.define for games, or the app's community.lexicon.app.entry / community.lexicon.app.profile for apps listed from those. Use as the subject of fyi.atstore.listing.review. Lookups also accept a converted listing's community.lexicon.app record.",
            },
            limit: {
              type: "integer",
              minimum: 1,
              maximum: 100,
              default: 50,
            },
            cursor: {
              type: "string",
              maxLength: 512,
            },
          },
        },
        output: {
          encoding: "application/json",
          schema: {
            type: "object",
            required: ["reviews"],
            properties: {
              cursor: {
                type: "string",
                maxLength: 512,
              },
              reviews: {
                type: "array",
                items: {
                  type: "ref",
                  ref: "#listingReviewView",
                },
              },
            },
          },
        },
        errors: [
          {
            name: "ListingNotFound",
          },
          {
            name: "InvalidParams",
          },
          {
            name: "InvalidCursor",
          },
        ],
      },
    },
  },
  {
    lexicon: 1,
    id: "fyi.atstore.server.describe",
    defs: {
      main: {
        type: "query",
        description:
          "Describe this deployment's public XRPC surface and defaults.",
        parameters: {
          type: "params",
          properties: {},
        },
        output: {
          encoding: "application/json",
          schema: {
            type: "object",
            required: [
              "service",
              "publicReads",
              "reviewsWrittenOnAuthorRepo",
              "defaultListingLimit",
              "maxListingLimit",
              "maxReviewLimit",
              "methods",
            ],
            properties: {
              service: {
                type: "string",
                maxLength: 256,
              },
              did: {
                type: "string",
                format: "did",
                description:
                  "Service DID. Use it as the aud of service-auth tokens, or with serviceId as the atproto-proxy target (did#atstore_appview).",
              },
              serviceId: {
                type: "string",
                maxLength: 64,
                description:
                  "Fragment of the service entry in the DID document (#atstore_appview).",
              },
              publicReads: {
                type: "boolean",
              },
              reviewsWrittenOnAuthorRepo: {
                type: "boolean",
                description:
                  "When true, listing reviews are created via com.atproto.repo.createRecord on the author's PDS (fyi.atstore.listing.review); this service does not expose a write procedure for reviews.",
              },
              defaultListingLimit: {
                type: "integer",
              },
              maxListingLimit: {
                type: "integer",
              },
              maxReviewLimit: {
                type: "integer",
              },
              maxNotificationLimit: {
                type: "integer",
              },
              methods: {
                type: "array",
                items: {
                  type: "string",
                  maxLength: 512,
                },
              },
              authenticatedMethods: {
                type: "array",
                description:
                  "Methods that act for an account and need service auth.",
                items: {
                  type: "string",
                  maxLength: 512,
                },
              },
            },
          },
        },
      },
    },
  },
];
