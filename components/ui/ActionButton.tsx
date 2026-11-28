import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";

export type ActionButtonVariant = "primary" | "secondary" | "neutral" | "danger";
export type ActionButtonSize = "md" | "sm";

export const actionButtonVariants: Record<ActionButtonVariant, string> = {
  primary: "bg-[#1B4332] hover:bg-[#143326] text-[#ECFDF5]",
  secondary: "bg-emerald-900/10 text-[#1B4332] hover:bg-[#1B4332] hover:text-[#ECFDF5]",
  neutral: "bg-white border border-zinc-200 text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900",
  danger: "bg-white border border-zinc-200 text-zinc-600 hover:border-rose-300 hover:text-rose-700 hover:bg-rose-50/70",
};

type SharedProps = {
  variant?: ActionButtonVariant;
  size?: ActionButtonSize;
  className?: string;
  children: ReactNode;
};

type ActionButtonProps = SharedProps & (
  | ({ as?: "button" } & ButtonHTMLAttributes<HTMLButtonElement>)
  | ({ as: "a" } & AnchorHTMLAttributes<HTMLAnchorElement>)
);

const baseClass = "inline-flex items-center justify-center rounded-lg transition-colors font-medium disabled:pointer-events-none disabled:opacity-50";
const sizeClasses: Record<ActionButtonSize, string> = {
  md: "px-3.5 py-1.5 text-sm",
  sm: "px-2.5 py-1 text-xs",
};

export function ActionButton({
  as = "button",
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...props
}: ActionButtonProps) {
  const classes = `${baseClass} ${sizeClasses[size]} ${actionButtonVariants[variant]} ${className}`.trim();

  if (as === "a") {
    return <a className={classes} {...props as AnchorHTMLAttributes<HTMLAnchorElement>}>{children}</a>;
  }

  return <button className={classes} type="button" {...props as ButtonHTMLAttributes<HTMLButtonElement>}>{children}</button>;
}
