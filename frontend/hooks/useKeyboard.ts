"use client";

// DOM wiring for lib/keyboard.ts: focus trap + restore for dialogs, roving
// arrow navigation for lists/tables/menus/tabs, and the global form
// Enter-advance. POS zones (search combobox, cart, payment review) keep
// their own handlers and state machine; nothing here intercepts their keys:
// Enter-advance only acts inside <form> elements, and the POS screen is not
// a form (its one form, SerialPrompt, is a textarea + submit).

import { useCallback, useEffect, useRef } from "react";
import {
  decideEnterAdvance,
  decideRovingKey,
  isTypingTarget,
  moveIndex,
  trapTabIndex,
  type TargetDescriptor,
} from "@/lib/keyboard";

export const FOCUSABLE_SELECTOR =
  'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function describeTarget(el: Element | null): TargetDescriptor {
  if (!el) return {};
  const input = el as HTMLInputElement;
  return {
    tagName: el.tagName,
    type: el.tagName === "INPUT" ? input.type : undefined,
    isContentEditable: (el as HTMLElement).isContentEditable,
    role: el.getAttribute("role") ?? undefined,
  };
}

export function focusableIn(container: ParentNode): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (el) => el.tabIndex >= 0 && el.getClientRects().length > 0
  );
}

function focusAndSelect(el: HTMLElement) {
  el.focus();
  if (el instanceof HTMLInputElement && el.type !== "number") {
    try {
      el.select();
    } catch {
      // Some input types (date, month) reject select(); focus alone is fine.
    }
  }
}

// ---------------------------------------------------------------------------
// Focus trap + restore (dialogs/drawers)
//
// Traps stack: only the topmost dialog answers Tab/Escape, so a password
// prompt over the invoice drawer (or the camera scanner over the product
// form) closes first and focus returns into the dialog beneath it. The
// opener is captured once on mount — inline onClose props changing identity
// on parent re-renders must not re-run the trap and steal focus back to the
// first field mid-typing (the old Modal effect depended on onClose).
// ---------------------------------------------------------------------------

const trapStack: symbol[] = [];

export interface FocusTrapOptions {
  /** Escape closes via onClose. Off when a state machine owns Escape (POS review). */
  escape?: boolean;
  /** Selector for the element to focus first; "panel" focuses the container itself. */
  initialFocus?: string;
  restoreFocus?: boolean;
}

export function useFocusTrap<T extends HTMLElement>(onClose: () => void, options: FocusTrapOptions = {}) {
  const panelRef = useRef<T | null>(null);
  const onCloseRef = useRef(onClose);
  const optionsRef = useRef(options);
  useEffect(() => {
    onCloseRef.current = onClose;
    optionsRef.current = options;
  });

  useEffect(() => {
    if (!panelRef.current) return;
    const panel: HTMLElement = panelRef.current;
    const id = Symbol("focus-trap");
    trapStack.push(id);
    const opener = document.activeElement as HTMLElement | null;
    const isTop = () => trapStack[trapStack.length - 1] === id;

    // Initial focus: respect autoFocus already applied inside the panel,
    // then an explicit selector, then the first field, then the first
    // control that is not the dialog's close button.
    if (!panel.contains(document.activeElement)) {
      const opts = optionsRef.current;
      const initial =
        opts.initialFocus === "panel"
          ? panel
          : (opts.initialFocus ? panel.querySelector<HTMLElement>(opts.initialFocus) : null) ??
            panel.querySelector<HTMLElement>("[data-autofocus]") ??
            panel.querySelector<HTMLElement>("input:not([type='hidden']):not([disabled]),select:not([disabled]),textarea:not([disabled])") ??
            focusableIn(panel).find((el) => !el.hasAttribute("data-dialog-close")) ??
            focusableIn(panel)[0] ??
            panel;
      initial.focus();
    }

    function onKey(e: KeyboardEvent) {
      if (!isTop()) return;
      if (e.key === "Escape" && optionsRef.current.escape !== false) {
        // An open dropdown owns the first Esc; a second one closes us.
        if ((e.target as HTMLElement | null)?.closest?.('[data-dropdown-open="true"]')) return;
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusableIn(panel);
      if (items.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const wrap = trapTabIndex(items.indexOf(document.activeElement as HTMLElement), items.length, e.shiftKey);
      if (wrap !== null) {
        e.preventDefault();
        items[wrap].focus();
      }
    }

    function onFocusIn(e: FocusEvent) {
      if (!isTop()) return;
      if (e.target instanceof Node && !panel.contains(e.target)) {
        (focusableIn(panel)[0] ?? panel).focus();
      }
    }

    window.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocusIn);
      const at = trapStack.indexOf(id);
      if (at >= 0) trapStack.splice(at, 1);
      if (optionsRef.current.restoreFocus !== false && opener && opener !== document.body && opener.isConnected) {
        opener.focus();
      }
    };
    // Mount-only by design: onClose/options are read through refs.
  }, []);

  return panelRef;
}

/** True while any trapped dialog is open (global shortcuts stand down). */
export function isModalOpen(): boolean {
  return trapStack.length > 0 || !!document.querySelector('[aria-modal="true"]');
}

// ---------------------------------------------------------------------------
// Roving arrow navigation (tables, lists, sidebar, tabs, menus, card grids)
// ---------------------------------------------------------------------------

export interface RovingOptions {
  /** Items inside the container, e.g. "[data-kb-row]" or "a[href]". */
  itemSelector: string;
  orientation: "vertical" | "horizontal" | "grid" | "rows";
  /** Tabs: arrowing also activates the newly focused tab. */
  activateOnMove?: boolean;
  /** Maintain one tab stop (first/current item). Off for tabs/menus that manage their own. */
  manageTabIndex?: boolean;
  /** Letter keys jump to the next item starting with that letter (menus/sidebar). */
  typeahead?: boolean;
}

export function useRovingNavigation(options: RovingOptions) {
  const containerRef = useRef<HTMLElement | null>(null);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  const observerRef = useRef<MutationObserver | null>(null);

  const items = useCallback((): HTMLElement[] => {
    const container = containerRef.current;
    if (!container) return [];
    return [...container.querySelectorAll<HTMLElement>(optionsRef.current.itemSelector)].filter(
      (el) => el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled
    );
  }, []);

  const syncTabIndex = useCallback(() => {
    if (optionsRef.current.manageTabIndex === false) return;
    const list = items();
    if (list.length === 0) return;
    const focused = list.find((el) => el === document.activeElement || el.contains(document.activeElement));
    const stop = focused ?? list.find((el) => el.tabIndex === 0) ?? list[0];
    for (const el of list) el.tabIndex = el === stop ? 0 : -1;
  }, [items]);

  const ref = useCallback(
    (el: HTMLElement | null) => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      containerRef.current = el;
      if (!el) return;
      syncTabIndex();
      // Rows come and go with search filters/pagination; keep exactly one
      // tab stop without re-rendering the list.
      const observer = new MutationObserver(() => syncTabIndex());
      observer.observe(el, { childList: true, subtree: true });
      observerRef.current = observer;
    },
    [syncTabIndex]
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const opts = optionsRef.current;
      if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
      const target = e.target as HTMLElement;
      const item = target.closest<HTMLElement>(opts.itemSelector);
      const container = containerRef.current;
      if (!item || !container || !container.contains(item)) return;
      const list = items();
      const current = list.indexOf(item);
      if (current < 0) return;
      const editable = isTypingTarget(describeTarget(target));
      const onItem = target === item;

      // Table rows: ←/→ walk the controls inside the row (grid-style),
      // ↑/↓ (handled below) move between rows keeping the same column.
      if (opts.orientation === "rows" && (e.key === "ArrowRight" || e.key === "ArrowLeft") && !editable) {
        const controls = focusableIn(item);
        if (controls.length === 0) return;
        e.preventDefault();
        const at = controls.findIndex((el) => el === target || el.contains(target));
        const next =
          at < 0
            ? e.key === "ArrowRight"
              ? controls[0]
              : controls[controls.length - 1]
            : controls[moveIndex(at, e.key === "ArrowRight" ? 1 : -1, controls.length)];
        next.focus();
        return;
      }

      if (opts.typeahead && !editable && e.key.length === 1 && e.key !== " ") {
        const letter = e.key.toLowerCase();
        for (let hop = 1; hop <= list.length; hop++) {
          const candidate = list[(current + hop) % list.length];
          if ((candidate.textContent ?? "").trim().toLowerCase().startsWith(letter)) {
            e.preventDefault();
            candidate.focus();
            if (opts.activateOnMove) candidate.click();
            syncTabIndex();
            return;
          }
        }
        return;
      }

      const action = decideRovingKey(e.key, {
        count: list.length,
        current,
        orientation: opts.orientation === "rows" ? "vertical" : opts.orientation,
        onItem,
        editable,
        hasOpenAction: !!item.querySelector("[data-kb-open]") || item.hasAttribute("data-kb-clickable"),
        hasCheckbox: !item.hasAttribute("data-kb-no-toggle") && !!item.querySelector('input[type="checkbox"]:not([disabled])'),
      });
      if (action.type === "none") return;
      e.preventDefault();

      if (action.type === "open") {
        (item.querySelector<HTMLElement>("[data-kb-open]") ?? item).click();
        return;
      }
      if (action.type === "toggle") {
        item.querySelector<HTMLInputElement>('input[type="checkbox"]:not([disabled])')?.click();
        return;
      }
      const destination =
        list[action.type === "first" ? 0 : action.type === "last" ? list.length - 1 : action.index];
      if (!destination) return;
      if (!onItem && opts.orientation === "rows") {
        // Keep the column: focus the same-position control in the new row.
        const from = focusableIn(item);
        const to = focusableIn(destination);
        const at = from.findIndex((el) => el === target || el.contains(target));
        (to[Math.min(Math.max(at, 0), to.length - 1)] ?? destination).focus();
      } else {
        destination.focus();
      }
      destination.scrollIntoView({ block: "nearest" });
      if (opts.activateOnMove && onItem) destination.click();
      syncTabIndex();
    },
    [items, syncTabIndex]
  );

  return { ref, onKeyDown };
}

// ---------------------------------------------------------------------------
// Form Enter-advance (global, delegated)
// ---------------------------------------------------------------------------

const ADVANCEABLE_SELECTOR =
  'input:not([disabled]):not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="range"]):not([type="color"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="image"]),select:not([disabled]),textarea:not([disabled])';

/**
 * Mount once (Providers): Enter in any form field advances to the next
 * field and submits from the last one. Component handlers run first
 * (bubble order) and can stopPropagation/preventDefault to own Enter —
 * ProductModal's entry-field order and ReturnPanel's lookup do exactly
 * that; forms that own Enter entirely opt out with data-enter-advance="off"
 * (their text fields then swallow Enter instead of submitting early).
 */
export function FormEnterAdvance() {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Enter" || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== "function") return;
      const form = target.closest("form");
      if (!form) return;
      const fields = [...form.querySelectorAll<HTMLElement>(ADVANCEABLE_SELECTOR)].filter(
        (el) => el.getClientRects().length > 0
      );
      const index = fields.indexOf(target);
      const action = decideEnterAdvance({
        ...describeTarget(target),
        hasNext: index >= 0 && index < fields.length - 1,
        optedOut: !!target.closest('[data-enter-advance="off"]'),
        isComposing: e.isComposing,
        shiftKey: e.shiftKey,
        // An open combobox that wanted Enter already stopped propagation;
        // reaching here with one open means "typed value stands, advance".
        dropdownOpen: false,
      });
      if (action === "advance" && index >= 0) {
        e.preventDefault();
        focusAndSelect(fields[index + 1]);
      } else if (action === "prevent") {
        e.preventDefault();
      } else if (action === "submit" && !form.querySelector('button[type="submit"],input[type="submit"]')) {
        // No submit button: implicit submission is blocked in multi-field
        // forms, so request it explicitly. With a submit button present
        // (even disabled, e.g. while saving) native behaviour stands.
        e.preventDefault();
        form.requestSubmit();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return null;
}

// ---------------------------------------------------------------------------
// Menu button pattern (account menu, language menu): ↓/↑ opens and focuses
// an item, arrows/Home/End/typeahead move, Esc closes back to the trigger,
// Tab closes and continues to the next control after the trigger.
// ---------------------------------------------------------------------------

export function useMenuKeyboard({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const roving = useRovingNavigation({
    itemSelector: '[role^="menuitem"]',
    orientation: "vertical",
    manageTabIndex: false,
    typeahead: true,
  });
  const menuRef = roving.ref;
  const menuContainerRef = useRef<HTMLElement | null>(null);

  const focusItem = useCallback((which: "first" | "last" | "selected") => {
    requestAnimationFrame(() => {
      const menu = menuContainerRef.current;
      if (!menu) return;
      const items = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')].filter(
        (el) => !(el as HTMLButtonElement).disabled
      );
      const target =
        which === "selected"
          ? items.find((el) => el.getAttribute("aria-checked") === "true") ?? items[0]
          : which === "last"
            ? items[items.length - 1]
            : items[0];
      target?.focus();
    });
  }, []);

  const onTriggerKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!open) setOpen(true);
        focusItem(e.key === "ArrowDown" ? "selected" : "last");
      }
    },
    [open, setOpen, focusItem]
  );

  const onMenuKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        setOpen(false);
        const trigger = triggerRef.current;
        if (!trigger) return;
        const all = focusableIn(document.body).filter(
          (el) => !menuContainerRef.current?.contains(el)
        );
        const at = all.indexOf(trigger);
        const next = all[at + (e.shiftKey ? -1 : 1)] ?? trigger;
        next.focus();
        return;
      }
      roving.onKeyDown(e);
    },
    [setOpen, roving]
  );

  const ref = useCallback(
    (el: HTMLElement | null) => {
      menuContainerRef.current = el;
      menuRef(el);
    },
    [menuRef]
  );

  return { triggerRef, menuRef: ref, menuOnKeyDown: onMenuKeyDown, triggerOnKeyDown: onTriggerKeyDown };
}

/** ArrowDown from a section search box lands on the first table row. */
export function focusFirstKeyboardRow(): boolean {
  const row = document.querySelector<HTMLElement>("[data-kb-row]");
  if (!row) return false;
  row.focus();
  row.scrollIntoView({ block: "nearest" });
  return true;
}
