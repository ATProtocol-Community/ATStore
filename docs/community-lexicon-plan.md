# Moving listings to the community app lexicons

Tracks [#7](https://github.com/ATProtocol-Community/ATStore/issues/7). Listings move from
`fyi.atstore.listing.detail` to the Lexicon Community's `community.lexicon.app.entry` and
`community.lexicon.app.profile`, plus a small `fyi.atstore.listing.sidecar` record for what those
schemas don't hold.

Counts below were read from public records on 2026-12-09 and include unapproved listings.

## Records

| Ours                                                 | Community record                               |
| ---------------------------------------------------- | ---------------------------------------------- |
| Name, tagline, description, URL, links, images, tags | Direct equivalents                             |
| Product account                                      | `profileDid` on an entry; implied on a profile |
| Donate, license, blog and community links            | Our own link roles (`role` is an open field)   |
| **Slug, categories, team, game, migrated-from URI**  | **`fyi.atstore.listing.sidecar`**              |

- The sidecar has the **same repo and record key** as the community record: a TID for an entry,
  `self` for a profile. That pairing is the link; there is no separate reference field.
- `listing.detail` can't be slimmed down instead: lexicon rules don't let a required field become
  optional.
- `listing.detail` keeps being written next to the new records, so older readers and the URIs that
  about 3,400 reviews and favorites point at keep working.

## Which record a listing gets

1. Hosted by the store: `entry`.
2. Hosted by an owner: `profile` when it is the account's only listing, the listing's product
   account is that account, and the account's handle is the app's website domain. Otherwise `entry`.
3. If the account already has a profile with the same name and description, only the sidecar is
   added. If the text differs, the listing gets an `entry` and the profile is left alone.

Publishing a sidecar is the owner's opt-in: a community profile without one never changes a listing.

## Owners: signing in is the whole conversion

Site sessions last 30 days, so active owners sign in again within a month of release.

1. At sign-in we look up the handle. If that account hosts (or can claim) a listing, or is on its
   way to create one, we add the community permission to the consent screen. Other people's consent
   screen doesn't change.
2. After they approve, all their listings convert in the background. Images over the community
   lexicon's 2 MB limit are shrunk and default alt text is filled in.
3. Owners who are already signed in get an Upgrade button on Manage listings.

If an owner deletes a listing's community record or sidecar, even in another app, we don't recreate
it. "Publish for other directories" in the listing's menu brings it back.

If conversion fails or they decline, the old listing keeps working and the next sign-in tries again.

## Never publish for an owner who moved their listing

The store must not publish community records about a listing its owner has moved to their own
account. Claiming leaves the store's old `listing.detail` behind (97 of the store's 418 records), so
this needs an explicit check:

1. **Before publishing**, the backfill starts from the listings the database says the store hosts,
   never from the store account's records. It then checks each one against every other account's
   public `listing.detail` records: one that migrated from the store's record is skipped, and one
   that shares a slug or URL is skipped and listed for review. Anyone can list any URL, so a match
   doesn't prove ownership.
2. **On claim**, once the owner's records are saved, the store's entry and sidecar are deleted.
3. **Daily**, the same check deletes store entries whose listing is verified in an owner's account
   and reports unclear cases. A record merely claiming to have migrated from ours isn't enough:
   anyone can publish one.

A dry run against public records on 2026-12-09 would publish 311 listings, skip 94 that moved, and
hold 7 for review. After review, publish one with `--include=<slug>`.

Listings of owners who haven't signed in stay in the old format.

## Steps

- [x] Merge [#65](https://github.com/ATProtocol-Community/ATStore/pull/65) (listing to community record conversion)
- [x] Sidecar lexicon and permission set
- [x] Write community records next to `listing.detail`
- [x] Read edits made to community records elsewhere
- [x] Store backfill and daily check
- [x] Owner conversion at sign-in
- [ ] Alt text fields in the listing form; "make this my official profile"
- [ ] Switch the API and docs to community URIs; then freeze `listing.detail`
- [x] Queue unlisted apps that publish a community profile or entry (`pnpm listing:community-discover`, daily)

Out of scope: reviews and favorites. The community ratings lexicon is still a draft.

## Release order

Everything is behind `COMMUNITY_APP_RECORDS=1`, so merging changes nothing until it is set.

1. Apply migration `0047` to production. `main` auto-deploys and doesn't migrate.
2. Publish the lexicons (`fyi.atstore.listing.sidecar`, then `fyi.atstore.authBasic`). Wait 24
   hours: servers may cache the old permission set that long.
3. Merge and deploy.
4. Add `community.lexicon.app.entry`, `community.lexicon.app.profile` and
   `fyi.atstore.listing.sidecar` to Tap's `TAP_COLLECTION_FILTERS`.
5. Set `COMMUNITY_APP_RECORDS=1` on App. Convert one test owner account end to end.
6. `pnpm listing:community-sync` (dry run), review the list, then `pnpm listing:community-sync --write`.
7. Schedule `pnpm listing:community-sync --clean-only --write` daily.
