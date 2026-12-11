export const names = {
  listings: "New listings",
  favorites: "Favorites",
  reviews: "Reviews",
  mentions: "Bluesky mentions",
};
const format = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
export function date(value: string) {
  return format.format(new Date(value));
}
export const number = new Intl.NumberFormat("en-US");
