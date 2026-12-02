import clsx from "clsx";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "officer" | "guest" | "dismiss";
type Size = "sm" | "md";

/**
 * v1.8 (SPEC.md §13.16): one style per kind — primary (filled green), secondary (outlined),
 * danger (filled red), ghost (text only, for close / menu buttons). At least 44 px tall on phones.
 * v1.24 (SPEC.md §13.23): the review actions, also used for buttons of the same kind elsewhere —
 * officer (add an officer: green outline → filled dark green with a slight lift), guest (add as a
 * guest: blue outline, bold → light blue) and dismiss (remove / dismiss: grey → light red, red text).
 * All three: pointer cursor, pressed state, the global :focus-visible ring (globals.css).
 */
const base =
  "inline-flex items-center justify-center gap-2 rounded-lg border text-center font-medium leading-tight transition-[color,background-color,border-color,box-shadow,transform] duration-150 disabled:cursor-not-allowed disabled:opacity-60";
/** v1.24: officer "add" look; shared with CandidateButton (components/ui/candidate-button.tsx). */
export const officerAddClass =
  "cursor-pointer border-brand-700 bg-white text-brand-800 enabled:hover:-translate-y-px enabled:hover:border-brand-800 enabled:hover:bg-brand-800 enabled:hover:text-white enabled:hover:shadow-md focus-visible:border-brand-800 focus-visible:bg-brand-800 focus-visible:text-white enabled:active:translate-y-0 enabled:active:bg-brand-900 enabled:active:shadow-none motion-reduce:enabled:hover:translate-y-0";
/** v1.24: the small "বাদ দিন" inside a chip (participant / guest lists): the dismiss look, chip-sized. */
export const dismissChipClass =
  "cursor-pointer rounded-full px-2 py-0.5 text-xs font-medium text-slate-600 transition-colors duration-150 hover:bg-red-50 hover:text-red-700 active:bg-red-100";
const variants: Record<Variant, string> = {
  primary: "border-brand-700 bg-brand-700 text-white hover:border-brand-800 hover:bg-brand-800",
  secondary:
    "border-(--color-input-border) bg-white text-brand-800 hover:border-brand-700 hover:bg-brand-50",
  ghost: "border-transparent text-slate-700 hover:bg-slate-100",
  danger: "border-red-600 bg-red-600 text-white hover:border-red-700 hover:bg-red-700",
  officer: officerAddClass,
  guest:
    "cursor-pointer border-info bg-white font-semibold text-info enabled:hover:bg-info-tint enabled:active:bg-info-tint-strong",
  dismiss:
    "cursor-pointer border-slate-300 bg-white font-normal text-slate-600 enabled:hover:border-red-200 enabled:hover:bg-red-50 enabled:hover:text-red-700 enabled:active:bg-red-100",
};
const sizes: Record<Size, string> = {
  sm: "min-h-11 px-3 py-1 text-sm sm:min-h-9",
  md: "min-h-11 px-4 py-1.5 text-[15px] sm:min-h-10",
};

export function buttonClass(variant: Variant = "primary", size: Size = "md", className?: string) {
  return clsx(base, variants[variant], sizes[size], className);
}

interface ButtonProps extends ComponentProps<"button"> {
  variant?: Variant;
  size?: Size;
  /** Disables the button and (optionally) swaps the text, e.g. "Saving…". */
  loading?: boolean;
  loadingText?: ReactNode;
}

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  loadingText,
  className,
  disabled,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClass(variant, size, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && loadingText ? loadingText : children}
    </button>
  );
}

interface LinkButtonProps extends ComponentProps<typeof Link> {
  variant?: Variant;
  size?: Size;
}

export function LinkButton({
  variant = "primary",
  size = "md",
  className,
  ...rest
}: LinkButtonProps) {
  return <Link className={buttonClass(variant, size, className)} {...rest} />;
}
