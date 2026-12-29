"use client";

import { useEffect, useState } from "react";
import { EASY_MODE_EVENT, applyEasyMode, loadEasyMode, saveEasyMode } from "@/lib/easyMode";
import { useMe } from "@/hooks/useAuth";

/** Easy Mode state, shared across header toggle, Inventory and POS. */
export function useEasyMode() {
  const { data: me } = useMe();
  const [easy, setEasy] = useState(false);

  useEffect(() => {
    const initial = loadEasyMode(me?.id);
    setEasy(initial);
    applyEasyMode(initial);
    const onChange = (e: Event) => setEasy(Boolean((e as CustomEvent).detail));
    window.addEventListener(EASY_MODE_EVENT, onChange);
    return () => window.removeEventListener(EASY_MODE_EVENT, onChange);
  }, [me?.id]);

  const toggle = () => {
    const next = !easy;
    setEasy(next);
    saveEasyMode(next, me?.id);
    return next;
  };

  return { easy, toggle };
}
