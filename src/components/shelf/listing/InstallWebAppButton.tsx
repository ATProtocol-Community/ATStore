import type { StyleXStyles } from "@stylexjs/stylex";

import { Download } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import type { InstallableWebApp } from "../../../lib/web-app-manifest";

import { Button } from "../../../design-system/button";
import { getHomeScreenSteps } from "../../../lib/ios-home-screen";
import { HomeScreenDialog } from "./HomeScreenDialog";

/** Web Install API: on by default in Chrome and Edge 158+ on desktop. */
type InstallingNavigator = Navigator & {
  install: (options: {
    manifest: string;
    manifestId?: string;
  }) => Promise<unknown>;
};

const subscribe = () => () => {};

/** How this browser installs web apps. Null on the server and while hydrating. */
function useInstallMethod() {
  return useSyncExternalStore(
    subscribe,
    () => ("install" in navigator ? "browser" : getHomeScreenSteps(navigator)),
    () => null,
  );
}

/**
 * Installs the listing's web app (PWA): from the browser's own prompt where a page
 * can ask for it, with instructions on iPhone and iPad, and otherwise nothing.
 */
export function InstallWebAppButton({
  name,
  url,
  webApp,
  style,
}: {
  name: string;
  url: string;
  webApp: InstallableWebApp;
  style?: StyleXStyles;
}) {
  const method = useInstallMethod();
  const [status, setStatus] = useState<"idle" | "pending" | "failed">("idle");

  if (!method) return null;
  if (method !== "browser") {
    return (
      <HomeScreenDialog name={name} url={url} steps={method} style={style} />
    );
  }

  async function install() {
    setStatus("pending");
    try {
      await (navigator as InstallingNavigator).install({
        manifest: webApp.manifestUrl,
        ...(webApp.manifestId ? { manifestId: webApp.manifestId } : {}),
      });
      setStatus("idle");
    } catch (error) {
      // AbortError: they closed the browser's prompt.
      const cancelled =
        error instanceof DOMException && error.name === "AbortError";
      setStatus(cancelled ? "idle" : "failed");
    }
  }

  return (
    <Button
      variant="secondary"
      size="lg"
      style={style}
      aria-label={status === "failed" ? undefined : `Install ${name}`}
      isPending={status === "pending"}
      isDisabled={status !== "idle"}
      onPress={() => void install()}
    >
      <Download />
      {status === "failed" ? "Couldn’t install" : "Install"}
    </Button>
  );
}
