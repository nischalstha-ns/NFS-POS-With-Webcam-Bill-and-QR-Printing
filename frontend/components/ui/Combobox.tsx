"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { clsx } from "clsx";
import { ChevronDown } from "lucide-react";
import { filterOptions } from "@/lib/productEntry";
import { nextHighlight } from "@/lib/posKeyboard";

export interface ComboboxOption {
  value: string;
  label: string;
  /** Recently used — shown with a badge; ordering is the caller's job. */
  recent?: boolean;
}

interface ComboboxProps {
  label: string;
  value: string;
  options: ComboboxOption[];
  onChange: (value: string) => void;
  /** Free-text fields (category) keep whatever is typed; closed lists
   *  (unit, supplier) revert to the chosen option on blur. */
  freeText?: boolean;
  placeholder?: string;
  recentLabel: string;
  noMatchesLabel: string;
  error?: string;
  /** Marks the input as part of the form's Enter-to-advance order. */
  entryField?: boolean;
}

/**
 * Accessible combobox replacing native <select>/datalist where fast entry
 * matters: type-to-filter, ↑/↓/Home/End highlight, Enter selects the
 * highlighted option while open (and is left for the form's
 * advance-to-next-field when closed), Esc closes the dropdown first —
 * a second Esc reaches the modal. Hover and keyboard highlight are the
 * same state, so they always mirror each other.
 */
export function Combobox({
  label,
  value,
  options,
  onChange,
  freeText = false,
  placeholder,
  recentLabel,
  noMatchesLabel,
  error,
  entryField = false,
}: ComboboxProps) {
  const id = useId();
  const listboxId = `${id}-listbox`;
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  // Text being typed; null = show the chosen option's label instead.
  const [typed, setTyped] = useState<string | null>(null);

  const selected = options.find((o) => o.value === value);
  const display = typed ?? (freeText ? value : selected?.label ?? value);
  const visible = useMemo(
    () => (typed === null ? options : filterOptions(options, typed, (o) => o.label)),
    [options, typed]
  );

  // Keep the highlighted option in view while arrowing.
  useEffect(() => {
    if (!open || highlight < 0) return;
    listRef.current?.children[highlight]?.scrollIntoView({ block: "nearest" });
  }, [open, highlight]);

  function openList(highlightValue = true) {
    setOpen(true);
    if (highlightValue) {
      const idx = visible.findIndex((o) => o.value === value);
      setHighlight(idx >= 0 ? idx : visible.length > 0 ? 0 : -1);
    }
  }

  function closeList() {
    setOpen(false);
    setHighlight(-1);
    setTyped(null); // closed lists revert to the chosen label; free text already committed
  }

  function choose(option: ComboboxOption) {
    onChange(option.value);
    setTyped(null);
    setOpen(false);
    setHighlight(-1);
    inputRef.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (!open) openList();
        else setHighlight((h) => nextHighlight(h, 1, visible.length));
        break;
      case "ArrowUp":
        e.preventDefault();
        if (!open) openList();
        else setHighlight((h) => nextHighlight(h, -1, visible.length));
        break;
      case "Home":
        if (open) {
          e.preventDefault();
          setHighlight(visible.length > 0 ? 0 : -1);
        }
        break;
      case "End":
        if (open) {
          e.preventDefault();
          setHighlight(visible.length - 1);
        }
        break;
      case "Enter":
        // Open + highlighted: select it and stay in the field (the form's
        // Enter-advance must not also fire). Otherwise let the event bubble
        // so the form advances / submits with the typed or chosen value.
        if (open && highlight >= 0 && visible[highlight]) {
          e.preventDefault();
          e.stopPropagation();
          choose(visible[highlight]);
        } else if (open) {
          closeList();
        }
        break;
      case "Escape":
        if (open) {
          // Close only the dropdown; Modal guards on data-dropdown-open so
          // this Esc does not also close the dialog.
          e.preventDefault();
          e.stopPropagation();
          closeList();
        }
        break;
      case "Tab":
        if (open) closeList();
        break;
    }
  }

  return (
    <div className="relative flex flex-col gap-1.5" data-dropdown-open={open || undefined}>
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
      </label>
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-activedescendant={open && highlight >= 0 ? `${id}-option-${highlight}` : undefined}
          aria-autocomplete="list"
          aria-invalid={!!error}
          autoComplete="off"
          placeholder={placeholder}
          value={display}
          data-entry-field={entryField || undefined}
          data-dropdown-open={open || undefined}
          className={clsx(
            "w-full rounded-lg border border-border bg-surface px-3 py-2.5 pr-9 text-sm text-foreground placeholder:text-foreground/40",
            "hover:border-brand/50 focus:outline-none focus:ring-2 focus:ring-brand",
            error && "border-danger focus:ring-danger"
          )}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const text = e.target.value;
            setTyped(text);
            if (freeText) onChange(text);
            setOpen(true);
            // Highlight the best match so Enter can take it immediately.
            const matches = filterOptions(options, text, (o) => o.label);
            setHighlight(matches.length > 0 ? 0 : -1);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (open) closeList();
            else setTyped(null);
          }}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={label}
          aria-expanded={open}
          className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-lg text-foreground/50 hover:bg-surface-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          onMouseDown={(e) => {
            e.preventDefault(); // keep focus in the input
            if (open) closeList();
            else {
              inputRef.current?.focus();
              openList();
            }
          }}
        >
          <ChevronDown className={clsx("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <ul
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={label}
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-surface py-1 shadow-[var(--shadow-float)]"
        >
          {visible.length === 0 ? (
            <li role="option" aria-selected={false} aria-disabled="true" className="px-3 py-2 text-sm text-foreground/50">
              {noMatchesLabel}
            </li>
          ) : (
            visible.map((option, i) => (
              <li
                key={option.value || "__none"}
                id={`${id}-option-${i}`}
                role="option"
                aria-selected={option.value === value}
                className={clsx(
                  "flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm",
                  i === highlight ? "bg-brand/10 text-foreground" : "text-foreground/80 hover:bg-surface-muted",
                  option.value === value && "font-semibold"
                )}
                onMouseEnter={() => setHighlight(i)}
                onMouseDown={(e) => {
                  e.preventDefault(); // select before the input blurs
                  choose(option);
                }}
              >
                <span className="truncate">{option.label}</span>
                {option.recent && (
                  <span className="shrink-0 rounded-full bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand">
                    {recentLabel}
                  </span>
                )}
              </li>
            ))
          )}
        </ul>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
