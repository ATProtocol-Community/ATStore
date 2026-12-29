/**
 * The ATStore logo mark: the Bricolage Grotesque "@" (outlined) in cream on a
 * cobalt tile. Mirrors the light version of `public/logo.svg`, inlined because
 * Satori can't load same-origin `<img src="/logo.svg" />` reliably during
 * rendering, and ignores CSS fills in an SVG `<style>` block (so the fills here
 * are attributes).
 */
const AT_RING_PATH =
  "M467 -120Q362 -120 279.5 -95.0Q197 -70 140.0 -20.5Q83 29 53.0 102.5Q23 176 23 273Q23 369 53.0 443.0Q83 517 140.0 566.5Q197 616 279.5 641.5Q362 667 467 667Q571 667 653.5 642.0Q736 617 794.0 567.0Q852 517 882.5 443.5Q913 370 913 273Q913 176 882.5 102.0Q852 28 794.0 -21.0Q736 -70 653.5 -95.0Q571 -120 467 -120ZM467 5Q574 5 644.0 33.5Q714 62 748.5 121.5Q783 181 783 273Q783 364 748.0 423.5Q713 483 643.0 512.5Q573 542 467 542Q360 542 290.5 513.0Q221 484 187.0 424.5Q153 365 153 273Q153 181 187.0 121.5Q221 62 290.5 33.5Q360 5 467 5Z";
const AT_LETTER_PATH =
  "M382 64Q350 64 319.0 74.5Q288 85 268.0 109.5Q248 134 248 175Q248 214 265.0 237.5Q282 261 309.0 274.5Q336 288 367.0 295.0Q398 302 425 306Q461 312 485.0 317.0Q509 322 520.5 329.5Q532 337 532 350Q532 358 527.5 365.5Q523 373 512.0 378.0Q501 383 481 383Q463 383 444.5 377.5Q426 372 414.0 360.0Q402 348 404 328L270 334Q267 378 282.5 409.0Q298 440 327.0 459.0Q356 478 394.0 487.0Q432 496 474 496Q532 496 572.0 480.0Q612 464 636.0 434.5Q660 405 670.5 363.5Q681 322 681 271V213Q681 197 681.0 175.5Q681 154 681.0 133.0Q681 112 681.0 98.0Q681 84 681 83H550Q549 113 549.0 142.5Q549 172 548 202H542Q535 161 515.0 129.5Q495 98 461.5 81.0Q428 64 382 64ZM446 172Q459 172 473.5 176.5Q488 181 501.0 191.0Q514 201 522.5 219.0Q531 237 531 264V286L554 300Q547 285 529.0 276.5Q511 268 489.5 262.5Q468 257 448.0 250.5Q428 244 415.0 233.5Q402 223 402 205Q402 188 414.5 180.0Q427 172 446 172Z";

export function AtStoreMark({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width="100" height="100" rx="22.5" fill="#1c4ef5" />
      <g
        fill="#f2efe8"
        transform="translate(50 50) scale(0.07865 -0.07865) translate(-468 -273.5)"
      >
        <path d={AT_RING_PATH} />
        <path d={AT_LETTER_PATH} />
      </g>
    </svg>
  );
}

/**
 * `AtStoreLogo` for Satori: "at·store" in Bricolage ExtraBold with an accent dot. The card
 * must load the "site" fonts (`getOgFonts("site")`).
 */
export function AtStoreWordmark({
  fontSize,
  accent,
}: {
  fontSize: number;
  accent: string;
}) {
  return (
    <div
      style={{
        display: "flex",
        fontFamily: "Bricolage Grotesque",
        fontSize,
        fontWeight: 800,
        letterSpacing: "-0.025em",
        lineHeight: 1,
      }}
    >
      at
      <span style={{ color: accent, margin: "0 1px" }}>·</span>
      store
    </div>
  );
}
