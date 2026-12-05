import * as stylex from "@stylexjs/stylex";
import { Link as RouterLink } from "@tanstack/react-router";

import type { ListingTeamMember } from "../../../lib/atproto/listing-record";
import type { SnapshotTeamMember } from "../../../lib/listing-page-snapshot.types";

import { animationDuration } from "../../../design-system/theme/animations.stylex";
import { uiColor } from "../../../design-system/theme/color.stylex";
import { fontWeight } from "../../../design-system/theme/typography.stylex";
import { PersonAvatar } from "../account/PersonAvatar";
import { DetailRow } from "./ListingParts";

const styles = stylex.create({
  list: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    display: "flex",
    flexBasis: "100%",
    flexDirection: "column",
    rowGap: 12,
    minWidth: 0,
  },
  member: {
    alignItems: "center",
    columnGap: 10,
    display: "flex",
    minWidth: 0,
  },
  text: {
    display: "flex",
    flexDirection: "column",
    rowGap: 1,
    minWidth: 0,
  },
  name: {
    borderRadius: 2,
    overflow: "hidden",
    color: uiColor.text2,
    fontWeight: fontWeight.medium,
    lineHeight: 1.3,
    outlineColor: uiColor.text2,
    outlineOffset: 2,
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 2,
    textDecorationColor: {
      default: "transparent",
      ":hover": uiColor.text2,
    },
    textDecorationLine: "underline",
    textOverflow: "ellipsis",
    textUnderlineOffset: 3,
    transitionDuration: animationDuration.default,
    transitionProperty: "text-decoration-color",
    whiteSpace: "nowrap",
  },
  subtitle: {
    overflow: "hidden",
    color: uiColor.text1,
    fontSize: 13,
    lineHeight: 1.3,
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

function validHandle(handle: string | null | undefined): string | null {
  return handle && handle !== "handle.invalid" ? handle : null;
}

/**
 * Sidebar "Team" row: the people behind the listing, each with their role as
 * a subtitle and linking to their at-store profile. Order and roles come from
 * the record; names and avatars from the page snapshot (a member added since
 * the last snapshot still renders, just without a name or avatar).
 */
export function ListingTeamRow({
  team,
  profiles,
}: {
  team: ReadonlyArray<ListingTeamMember>;
  profiles: ReadonlyArray<SnapshotTeamMember> | undefined;
}) {
  if (team.length === 0) return null;
  const byDid = new Map((profiles ?? []).map((p) => [p.did, p]));

  return (
    <DetailRow term="Team">
      <ul {...stylex.props(styles.list)}>
        {team.map((member) => {
          const profile = byDid.get(member.did);
          const handle = validHandle(profile?.handle);
          const handleLabel = handle ? `@${handle}` : null;
          const name =
            profile?.displayName?.trim() || handleLabel || member.did;
          // Role when given; otherwise the handle, unless it is already the name.
          const subtitle =
            member.role?.trim() || (name === handleLabel ? null : handleLabel);
          return (
            <li key={member.did} {...stylex.props(styles.member)}>
              <PersonAvatar name={name} src={profile?.avatarUrl} size={32} />
              <span {...stylex.props(styles.text)}>
                <RouterLink
                  to="/profile/$actor"
                  params={{ actor: handle ?? member.did }}
                  {...stylex.props(styles.name)}
                >
                  {name}
                </RouterLink>
                {subtitle ? (
                  <span {...stylex.props(styles.subtitle)}>{subtitle}</span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </DetailRow>
  );
}
