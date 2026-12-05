import * as stylex from "@stylexjs/stylex";
import { Link as RouterLink } from "@tanstack/react-router";

import { animationDuration } from "../../../design-system/theme/animations.stylex";
import { uiColor } from "../../../design-system/theme/color.stylex";
import { shadow } from "../../../design-system/theme/shadow.stylex";
import { fontWeight } from "../../../design-system/theme/typography.stylex";
import { getDirectoryListingSlug } from "../../../lib/directory-listing-slugs";
import { ListingIcon } from "../ListingIcon";
import { ListingRating } from "../ListingRating";
import { PersonAvatar } from "./PersonAvatar";

const MAX_TEAMMATES_SHOWN = 4;

const styles = stylex.create({
  card: {
    padding: 20,
    borderColor: {
      default: uiColor.border1,
      ":hover": uiColor.border2,
    },
    borderRadius: 20,
    borderStyle: "solid",
    borderWidth: 1,
    backgroundColor: uiColor.bg,
    boxShadow: { default: shadow.none, ":hover": shadow.md },
    display: "flex",
    flexDirection: "column",
    position: "relative",
    rowGap: 16,
    transform: { default: null, ":hover": "translateY(-2px)" },
    transitionDuration: animationDuration.slow,
    transitionProperty: "border-color, box-shadow, transform",
    minWidth: 0,
  },
  head: {
    alignItems: "center",
    columnGap: 14,
    display: "flex",
    minWidth: 0,
  },
  titles: {
    display: "flex",
    flexDirection: "column",
    rowGap: 4,
    minWidth: 0,
  },
  /** The listing link covers the whole card; teammate links sit above it. */
  nameLink: {
    borderRadius: 4,
    overflow: "hidden",
    textDecoration: "none",
    color: uiColor.text2,
    fontSize: 16,
    fontWeight: fontWeight.semibold,
    letterSpacing: "-0.006em",
    outlineColor: uiColor.text2,
    outlineOffset: 2,
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 2,
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    "::after": {
      inset: 0,
      content: "''",
      position: "absolute",
    },
  },
  role: {
    borderRadius: 999,
    overflow: "hidden",
    paddingBlock: 2,
    paddingInline: 8,
    alignSelf: "flex-start",
    backgroundColor: uiColor.component1,
    color: uiColor.text2,
    fontSize: 12,
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "100%",
  },
  tagline: {
    margin: 0,
    overflow: "hidden",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 2,
    color: uiColor.text1,
    display: "-webkit-box",
    fontSize: 14,
    lineHeight: 1.45,
  },
  foot: {
    alignItems: "center",
    color: uiColor.text1,
    columnGap: 8,
    display: "flex",
    fontSize: 13,
    justifyContent: "space-between",
    rowGap: 8,
    marginTop: "auto",
  },
  team: {
    alignItems: "center",
    columnGap: 6,
    display: "flex",
    flexShrink: 0,
    // Stay right-aligned even when there is no rating beside it.
    marginLeft: "auto",
  },
  teamLabel: {
    color: uiColor.text1,
    fontSize: 12,
  },
  stack: {
    display: "flex",
  },
  mateLink: {
    borderRadius: "50%",
    display: "inline-flex",
    outlineColor: uiColor.text2,
    outlineOffset: 2,
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 2,
    position: "relative",
    zIndex: { default: 1, ":focus-visible": 2, ":hover": 2 },
    marginLeft: { default: -6, ":first-child": 0 },
  },
  mateAvatar: {
    boxShadow: `0 0 0 2px ${uiColor.bg}`,
  },
  more: {
    color: uiColor.text1,
    fontSize: 12,
    fontVariantNumeric: "tabular-nums",
    marginLeft: 4,
  },
});

export type ProfileWorkTeammate = {
  did: string;
  handle: string | null;
  displayName: string | null;
  avatarUrl: string | null;
};

export type ProfileWorkListing = {
  id: string;
  name: string;
  slug?: string | null;
  iconUrl: string | null;
  tagline: string | null;
  averageRating: number | string | null;
  reviewCount: number;
  /** The profile owner's role on this listing's team, if credited. */
  teamRole: string | null;
  teammates: Array<ProfileWorkTeammate>;
};

function teammateLabel(mate: ProfileWorkTeammate): string {
  const handle =
    mate.handle && mate.handle !== "handle.invalid" ? mate.handle : null;
  return mate.displayName?.trim() || (handle ? `@${handle}` : "Team member");
}

/**
 * A listing in a profile's "Work" grid: icon, name, the person's role, tagline,
 * rating, and the other people on the team. The card links to the listing;
 * each teammate avatar links to that person's profile.
 */
export function ProfileWorkCard({ listing }: { listing: ProfileWorkListing }) {
  const shown = listing.teammates.slice(0, MAX_TEAMMATES_SHOWN);
  const hidden = listing.teammates.length - shown.length;

  return (
    <article {...stylex.props(styles.card)}>
      <div {...stylex.props(styles.head)}>
        <ListingIcon name={listing.name} src={listing.iconUrl} size={52} />
        <div {...stylex.props(styles.titles)}>
          <RouterLink
            to="/products/$productId"
            params={{ productId: getDirectoryListingSlug(listing) }}
            {...stylex.props(styles.nameLink)}
          >
            {listing.name}
          </RouterLink>
          {listing.teamRole ? (
            <span {...stylex.props(styles.role)}>{listing.teamRole}</span>
          ) : null}
        </div>
      </div>
      {listing.tagline?.trim() ? (
        <p {...stylex.props(styles.tagline)}>{listing.tagline}</p>
      ) : null}
      <div {...stylex.props(styles.foot)}>
        <ListingRating
          rating={listing.averageRating}
          reviewCount={listing.reviewCount}
        />
        {shown.length > 0 ? (
          <div {...stylex.props(styles.team)}>
            <span {...stylex.props(styles.teamLabel)}>with</span>
            <span {...stylex.props(styles.stack)}>
              {shown.map((mate) => {
                const label = teammateLabel(mate);
                const handle =
                  mate.handle && mate.handle !== "handle.invalid"
                    ? mate.handle
                    : null;
                return (
                  <RouterLink
                    key={mate.did}
                    to="/profile/$actor"
                    params={{ actor: handle ?? mate.did }}
                    aria-label={label}
                    title={label}
                    {...stylex.props(styles.mateLink)}
                  >
                    <PersonAvatar
                      name={label}
                      src={mate.avatarUrl}
                      size={24}
                      style={styles.mateAvatar}
                    />
                  </RouterLink>
                );
              })}
            </span>
            {hidden > 0 ? (
              <span {...stylex.props(styles.more)}>+{hidden}</span>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}
