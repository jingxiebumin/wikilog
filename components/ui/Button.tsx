import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from "react";

export type ButtonVariant = "primary" | "secondary" | "neutral" | "danger";
export type ButtonSize = "md" | "sm";

export const buttonVariants: Record<ButtonVariant, string> = {
  primary: "bg-[#ECFDF5] border-[#1B4332] text-[#1B4332] hover:bg-[#1B4332] hover:border-[#1B4332] hover:text-white",
  secondary: "bg-emerald-900/10 border-emerald-900/10 text-[#1B4332] hover:bg-[#1B4332] hover:border-[#1B4332] hover:text-[#ECFDF5]",
  neutral: "bg-white border-zinc-900 text-zinc-900 hover:bg-[#ECFDF5] hover:border-[#1B4332] hover:text-[#1B4332]",
  danger: "bg-white border-zinc-200 text-zinc-600 hover:border-rose-300 hover:text-rose-700 hover:bg-rose-50/70",
};

type SharedProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  icon?: ReactNode;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
};

type ButtonProps = SharedProps & (
  | ({ as?: "button" } & ButtonHTMLAttributes<HTMLButtonElement>)
  | ({ as: "a" } & AnchorHTMLAttributes<HTMLAnchorElement>)
);

const sizeClasses: Record<ButtonSize, string> = {
  md: "h-9 px-3.5 text-sm rounded-lg",
  sm: "h-7 px-2.5 text-xs rounded-md",
};

export function Button({
  as = "button",
  variant = "primary",
  size = "md",
  className = "",
  icon,
  children,
  ref,
  ...props
}: ButtonProps) {
  const classes = `inline-flex items-center justify-center gap-1.5 text-sm font-medium border transition-colors cursor-pointer disabled:opacity-45 disabled:pointer-events-none ${sizeClasses[size]} ${buttonVariants[variant]} ${className}`.trim();

  const content = <>{icon ? <span className="w-3.5 h-3.5 shrink-0">{icon}</span> : null}{children}</>;

  if (as === "a") {
    return <a className={classes} {...props as AnchorHTMLAttributes<HTMLAnchorElement>}>{content}</a>;
  }

  return <button ref={ref} className={classes} type="button" {...props as ButtonHTMLAttributes<HTMLButtonElement>}>{content}</button>;
}
