"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useT } from "@/providers/locale-provider";

/**
 * v1.24 part 2 (SPEC.md §13.23): text longer than two lines is clamped, with the toggle
 * "আরও দেখুন ▾ / কম দেখুন ▴" (the arrow is an aria-hidden glyph, owner decision 2026-12-02).
 * The toggle appears only when the text really overflows (measured, also after a resize).
 */
export function ClampedText({ text, className }: { text: string; className?: string }) {
  const t = useT();
  const f = t.noticeFill;
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      // Only meaningful while clamped; once expanded the toggle stays.
      if (!el.classList.contains("line-clamp-2")) return;
      setOverflows(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);

  return (
    <div className={className}>
      <p
        ref={ref}
        id={id}
        data-clamped-text={expanded ? "expanded" : "clamped"}
        className={
          "rounded-md bg-slate-50 px-3 py-2 break-words text-slate-800 " +
          (expanded ? "" : "line-clamp-2")
        }
      >
        {text}
      </p>
      {(overflows || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 cursor-pointer rounded text-sm font-medium text-info hover:underline"
        >
          {expanded ? f.showLess : f.showMore}{" "}
          <span aria-hidden="true" data-v124-glyph>
            {expanded ? "▴" : "▾"}
          </span>
        </button>
      )}
    </div>
  );
}
