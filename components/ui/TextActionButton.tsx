import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";

export type TextActionVariant = "primary" | "neutral" | "danger";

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
  primary: "text-[#1B4332] hover:text-[#143326] hover:underline underline-offset-4 font-medium",
  neutral: "text-zinc-600 hover:text-zinc-900 hover:underline underline-offset-4",
  danger: "text-zinc-500 hover:text-rose-600 hover:underline underline-offset-4",
};

export function TextActionButton({
  as = "button",
  variant = "neutral",
  className = "",
  children,
  ...props
}: TextActionButtonProps) {
  const classes = `inline-flex items-center text-xs transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none bg-transparent border-0 p-0 ${variants[variant]} ${className}`.trim();

  if (as === "a") return <a className={classes} {...props as AnchorHTMLAttributes<HTMLAnchorElement>}>{children}</a>;
  return <button className={classes} type="button" {...props as ButtonHTMLAttributes<HTMLButtonElement>}>{children}</button>;
}
