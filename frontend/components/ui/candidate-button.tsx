import clsx from "clsx";
import type { ComponentProps } from "react";
import { officerAddClass } from "./button";

/**
 * v1.24 part 2 (SPEC.md §13.23): an officer candidate as one wide button — the name in bold on line 1,
 * "designation · wing" muted on line 2, the action ("+ যোগ করুন") on the right. Green outline; on
 * hover / keyboard focus it fills dark green with white text and lifts slightly (officerAddClass).
 */
export function CandidateButton({
  name,
  detail,
  action,
  className,
  type = "button",
  ...rest
}: Omit<ComponentProps<"button">, "children"> & {
  name: string;
  /** "designation · wing" (may be empty). */
  detail: string;
  action: string;
}) {
  return (
    <button
      type={type}
      data-candidate-button
      className={clsx(
        "group flex w-full items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-left transition-[color,background-color,border-color,box-shadow,transform] duration-150 disabled:cursor-not-allowed disabled:opacity-60",
        officerAddClass,
        className,
      )}
      {...rest}
    >
      <span className="min-w-0">
        <span className="block font-bold break-words text-slate-900 group-enabled:group-hover:text-white group-focus-visible:text-white">
          {name}
        </span>
        {detail && (
          <span className="block text-sm break-words text-slate-600 group-enabled:group-hover:text-white group-focus-visible:text-white">
            {detail}
          </span>
        )}
      </span>
      <span className="shrink-0 text-sm font-semibold">{action}</span>
    </button>
  );
}
