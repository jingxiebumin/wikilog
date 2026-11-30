import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";

export type TextActionVariant = "primary" | "secondary" | "danger";

type SharedProps = {
  variant?: TextActionVariant;
  className?: string;
  children: ReactNode;
};

type TextActionButtonProps = SharedProps & (
  | ({ as?: "button" } & ButtonHTMLAttributes<HTMLButtonElement>)
  | ({ as: "a" } & AnchorHTMLAttributes<HTMLAnchorElement>)
);

const variants: Record<TextActionVariant, string> = {
  primary: "text-emerald-600 hover:text-emerald-800 !text-emerald-600 hover:!text-emerald-800",
  secondary: "text-amber-600 hover:text-amber-700 !text-amber-600 hover:!text-amber-700",
  danger: "text-rose-600 hover:text-rose-700 !text-rose-600 hover:!text-rose-700",
};

export function TextActionButton({
  as = "button",
  variant = "primary",
  className = "",
  children,
  ...props
}: TextActionButtonProps) {
  const classes = `inline-flex items-center bg-transparent !bg-transparent !border-0 !p-0 text-xs font-medium !no-underline hover:!no-underline transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none !min-h-0 !min-w-0 ${variants[variant]} ${className}`.trim();

  if (as === "a") return <a className={classes} {...props as AnchorHTMLAttributes<HTMLAnchorElement>}>{children}</a>;
  return <button className={classes} type="button" {...props as ButtonHTMLAttributes<HTMLButtonElement>}>{children}</button>;
}
