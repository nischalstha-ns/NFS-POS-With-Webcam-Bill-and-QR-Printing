"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { EASY_MODE_EVENT, applyEasyMode, loadEasyMode, saveEasyMode } from "@/lib/easyMode";
import { useMe } from "@/hooks/useAuth";

/** Easy Mode state, shared across header toggle, Inventory and POS. */
export function useEasyMode() {
  const { data: me } = useMe();
  const userId = me?.id;
  const subscribe = useCallback((onChange: () => void) => {
    window.addEventListener(EASY_MODE_EVENT, onChange);
    return () => window.removeEventListener(EASY_MODE_EVENT, onChange);
  }, []);
  const getSnapshot = useCallback(() => loadEasyMode(userId), [userId]);
  // Server snapshot false keeps hydration in agreement; the stored value
  // takes over right after mount.
  const easy = useSyncExternalStore(subscribe, getSnapshot, () => false);

  useEffect(() => {
    applyEasyMode(easy);
  }, [easy]);

  const toggle = () => {
    const next = !easy;
    saveEasyMode(next, userId);
    return next;
  };

  return { easy, toggle };
}
