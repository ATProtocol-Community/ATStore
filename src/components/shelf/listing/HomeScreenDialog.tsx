import type { StyleXStyles } from "@stylexjs/stylex";
import type { ReactNode } from "react";

import * as stylex from "@stylexjs/stylex";
import {
  ArrowUpRight,
  ChevronDown,
  Download,
  Ellipsis,
  Share,
  SquarePlus,
  TextAlignStart,
} from "lucide-react";

import type { HomeScreenSteps } from "../../../lib/ios-home-screen";

import { Button } from "../../../design-system/button";
import {
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
} from "../../../design-system/dialog";
import { uiColor } from "../../../design-system/theme/color.stylex";
import { fontWeight } from "../../../design-system/theme/typography.stylex";

const styles = stylex.create({
  steps: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    color: uiColor.text2,
    counterReset: "step",
    display: "flex",
    flexDirection: "column",
    fontSize: 17,
    lineHeight: 1.4,
    rowGap: 16,
  },
  step: {
    alignItems: "baseline",
    columnGap: 14,
    counterIncrement: "step",
    display: "flex",
    "::before": {
      color: uiColor.text1,
      content: "counter(step)",
      flexShrink: 0,
      fontVariantNumeric: "tabular-nums",
      fontWeight: fontWeight.semibold,
    },
  },
  key: {
    fontWeight: fontWeight.semibold,
    whiteSpace: "nowrap",
  },
  icon: {
    marginInlineEnd: 5,
    verticalAlign: "-0.15em",
    height: 18,
    width: 18,
  },
  iconAlone: {
    marginInlineEnd: 0,
  },
  note: {
    color: uiColor.text1,
    fontSize: 14,
    lineHeight: 1.45,
    marginBottom: 0,
    marginTop: 20,
  },
  open: {
    flexGrow: 1,
  },
});

type Icon = typeof Share;

/** A control to tap, drawn the way iOS does. */
function Key({
  icon: IconComponent,
  children,
}: {
  icon: Icon;
  children?: ReactNode;
}) {
  return (
    <span {...stylex.props(styles.key)}>
      <IconComponent
        aria-hidden
        {...stylex.props(styles.icon, children == null && styles.iconAlone)}
      />
      {children}
    </span>
  );
}

function Step({ children }: { children: ReactNode }) {
  return (
    <li {...stylex.props(styles.step)}>
      <span>{children}</span>
    </li>
  );
}

/** Install button for iPhone and iPad, where people have to add the app themselves. */
export function HomeScreenDialog({
  name,
  url,
  steps,
  style,
}: {
  name: string;
  url: string;
  steps: HomeScreenSteps;
  style?: StyleXStyles;
}) {
  return (
    <Dialog
      size="sm"
      trigger={
        <Button
          variant="secondary"
          size="lg"
          style={style}
          aria-label={`Install ${name}`}
        >
          <Download />
          Install
        </Button>
      }
    >
      <DialogHeader>Add to Home Screen</DialogHeader>
      <DialogBody>
        <ol {...stylex.props(styles.steps)}>
          <Step>Open {name} with the button below.</Step>
          <Step>
            {steps === "pageMenu" ? (
              <>
                Tap <Key icon={TextAlignStart} /> next to the address, then{" "}
              </>
            ) : steps === "moreMenu" ? (
              <>
                Tap <Key icon={Ellipsis} /> next to the address, then{" "}
              </>
            ) : (
              "Tap "
            )}
            <Key icon={Share}>Share</Key>.
          </Step>
          <Step>
            Tap <Key icon={ChevronDown}>View More</Key>
            {steps === "share" ? " if you see it" : null}, then{" "}
            <Key icon={SquarePlus}>Add to Home Screen</Key>.
          </Step>
          <Step>
            Tap <span {...stylex.props(styles.key)}>Add</span>.
          </Step>
        </ol>
        <p {...stylex.props(styles.note)}>
          Can’t find it? Open {name} in Safari and try again.
        </p>
      </DialogBody>
      <DialogFooter>
        <Button
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          size="lg"
          style={styles.open}
        >
          Open {name}
          <ArrowUpRight />
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
