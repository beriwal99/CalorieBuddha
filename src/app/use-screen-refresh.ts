import { useEffect, useRef, useState } from "react";

type Screen = "diary" | "memories" | "trends";
const refreshInterval = 5000;

export function useScreenRefresh(screen: Screen) {
  const [revisions, setRevisions] = useState({ diary: 0, memories: 0, trends: 0 });
  const lastRefresh = useRef<Partial<Record<Screen, number>>>({});

  useEffect(() => {
    let timer: number | undefined;
    function refresh() {
      timer = undefined;
      if (document.hidden) return;
      lastRefresh.current[screen] = performance.now();
      setRevisions(previous => ({ ...previous, [screen]: previous[screen] + 1 }));
    }

    function onFocus() {
      if (document.hidden || timer !== undefined) return;
      const elapsed = performance.now() - (lastRefresh.current[screen] ?? 0);
      if (elapsed >= refreshInterval) refresh();
      else timer = window.setTimeout(refresh, refreshInterval - elapsed);
    }

    // Trends fetches on mount. Revisit hidden screens when their data may be stale.
    if (screen === "trends" || lastRefresh.current[screen] === undefined) {
      lastRefresh.current[screen] = performance.now();
    } else {
      onFocus();
    }
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearTimeout(timer);
    };
  }, [screen]);

  function refreshAfterImport() {
    setRevisions(previous => ({ ...previous, diary: previous.diary + 1 }));
  }

  return { ...revisions, refreshAfterImport };
}
