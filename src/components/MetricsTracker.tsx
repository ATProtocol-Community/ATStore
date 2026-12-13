import { useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";

import {
  flushMetrics,
  getTrackedUrl,
  isMetricsEnabled,
  trackMetric,
} from "../lib/metrics";

/** Outside the component so a remount doesn't count the same page again. */
let lastPath: string | null = null;

/**
 * Sends page views, and clicks on links to other sites. A click inside an element with
 * `data-metrics-listing` / `data-metrics-product` also counts for that listing.
 */
export function MetricsTracker() {
  // Null while navigating, so redirects only count where they end up.
  const path = useRouterState({
    select: (state) =>
      state.status === "idle" ? state.location.pathname : null,
  });
  const routeId = useRouterState({
    select: (state) => state.matches.at(-1)?.routeId,
  });

  useEffect(() => {
    if (!isMetricsEnabled || path === null || path === lastPath) return;
    const isLanding = lastPath === null;
    lastPath = path;
    const referrer = isLanding ? getTrackedUrl(document.referrer) : null;
    trackMetric("page_view", {
      // No query string: sign-in redirects put the viewer's handle in it.
      path,
      route: routeId,
      referrer: referrer ? new URL(referrer).origin : null,
    });
  }, [path, routeId]);

  useEffect(() => {
    if (!isMetricsEnabled) return;

    function handleClick(event: MouseEvent) {
      // `auxclick` also fires for the right button, which opens a menu.
      if (event.type === "auxclick" && event.button !== 1) return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      const url = link ? getTrackedUrl(link.href) : null;
      if (!link || !url || new URL(url).origin === location.origin) return;
      const listing = link.closest<HTMLElement>(
        "[data-metrics-listing], [data-metrics-product]",
      );
      trackMetric("link_click", {
        url,
        path: location.pathname,
        listing: listing?.dataset.metricsListing,
        product: listing?.dataset.metricsProduct,
      });
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") flushMetrics();
    }

    // Capture phase: some components stop clicks from bubbling.
    document.addEventListener("click", handleClick, true);
    document.addEventListener("auxclick", handleClick, true);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    globalThis.addEventListener("pagehide", flushMetrics);
    return () => {
      document.removeEventListener("click", handleClick, true);
      document.removeEventListener("auxclick", handleClick, true);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      globalThis.removeEventListener("pagehide", flushMetrics);
    };
  }, []);

  return null;
}
