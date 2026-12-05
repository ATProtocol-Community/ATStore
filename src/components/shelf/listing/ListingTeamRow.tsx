import * as stylex from "@stylexjs/stylex";
import { Link as RouterLink } from "@tanstack/react-router";

import type { ListingTeamMember } from "../../../lib/atproto/listing-record";
import type { SnapshotTeamMember } from "../../../lib/listing-page-snapshot.types";

import { animationDuration } from "../../../design-system/theme/animations.stylex";
import { uiColor } from "../../../design-system/theme/color.stylex";
import { PersonAvatar } from "../account/PersonAvatar";
import { DetailRow } from "./ListingParts";

const styles = stylex.create({
  member: {
    paddingBlock: 2,
    alignItems: "center",
    columnGap: 8,
    display: "flex",
    minWidth: 0,
  },
  link: {
    borderRadius: 2,
    overflow: "hidden",
    color: uiColor.text2,
    outlineColor: uiColor.text2,
    outlineOffset: 2,
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 2,
    textDecorationColor: {
      default: uiColor.border2,
      ":hover": uiColor.text2,
    },
    textDecorationLine: "underline",
    textOverflow: "ellipsis",
    textUnderlineOffset: 3,
    transitionDuration: animationDuration.default,
    transitionProperty: "text-decoration-color",
    whiteSpace: "nowrap",
    minWidth: 0,
  },
  role: {
    color: uiColor.text1,
    flexShrink: 0,
  },
});

function validHandle(handle: string | null | undefined): string | null {
  return handle && handle !== "handle.invalid" ? handle : null;
}

/**
 * Sidebar "Team" row: the people behind the listing, each linking to their
 * at-store profile. Order and roles come from the record; names and avatars
 * from the page snapshot (a member added since the last snapshot still
 * renders, just without a name or avatar).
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
    <DetailRow term="Team" stack>
      {team.map((member) => {
        const profile = byDid.get(member.did);
        const handle = validHandle(profile?.handle);
        const name =
          profile?.displayName?.trim() || (handle ? `@${handle}` : member.did);
        const role = member.role?.trim();
        return (
          <span key={member.did} {...stylex.props(styles.member)}>
            <PersonAvatar name={name} src={profile?.avatarUrl} size={20} />
            <RouterLink
              to="/profile/$actor"
              params={{ actor: handle ?? member.did }}
              {...stylex.props(styles.link)}
            >
              {name}
            </RouterLink>
            {role ? <span {...stylex.props(styles.role)}>{role}</span> : null}
          </span>
        );
      })}
    </DetailRow>
  );
}
