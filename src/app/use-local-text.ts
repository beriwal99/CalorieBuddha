"use client";

import { useState, useSyncExternalStore } from "react";

const changeEvent = "caloriebuddha:note-change";

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(changeEvent, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(changeEvent, callback);
  };
}

export function useLocalText(key: string | null, defaultValue = "") {
  const [failedValues, setFailedValues] = useState<Record<string, string>>({});
  const stored = useSyncExternalStore(subscribe, () => {
    if (!key) return null;
    try {
      return window.localStorage.getItem(key) ?? defaultValue;
    } catch {
      return null;
    }
  }, () => null);

  function save(value: string) {
    if (!key) return false;
    try {
      if (value || defaultValue) window.localStorage.setItem(key, value);
      else window.localStorage.removeItem(key);
      setFailedValues((previous) => {
        if (!(key in previous)) return previous;
        const updated = { ...previous };
        delete updated[key];
        return updated;
      });
      window.dispatchEvent(new Event(changeEvent));
      return true;
    } catch {
      setFailedValues((previous) => ({ ...previous, [key]: value }));
      return false;
    }
  }

  return {
    value: (key && failedValues[key]) ?? stored ?? defaultValue,
    failed: !key || key in failedValues || stored === null,
    save,
  };
}
