import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "border border-input bg-background hover:bg-accent hover:text-accent-foreground",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-md px-3",
        lg: "h-11 rounded-md px-8",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

/**
 * Owner 2026-11-29 («العين على كل زرار طباعة / تصدير»): a print / export / share / «… جديد» button anywhere on a
 * permissions-catalogue page gets its own show / hide switch, keyed by its text. The switch itself lives in
 * PermCustomize, which registers it here (no import back from this file).
 */
let wrapButton: ((label: string, el: React.ReactElement) => React.ReactNode) | null = null;
export const setButtonWrap = (fn: typeof wrapButton) => { wrapButton = fn; };
const SWITCHED = /طباع|اطبع|تصدير|Excel|إكسل|اكسل|PDF|CSV|مشاركة|واتساب|جديد/i;
const textOf = (n: React.ReactNode): string => {
  if (n == null || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(textOf).join(" ");
  if (React.isValidElement(n)) return textOf((n.props as { children?: React.ReactNode }).children);
  return "";
};
export const switchedButtonLabel = (props: { children?: React.ReactNode; title?: string; "aria-label"?: string }): string | null => {
  const label = (textOf(props.children).replace(/\s+/g, " ").trim() || props["aria-label"] || props.title || "").trim();
  return label && label.length <= 60 && SWITCHED.test(label) ? label : null;
};

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    const el = <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
    const label = !asChild && wrapButton ? switchedButtonLabel(props) : null;
    return label ? <>{wrapButton!(label, el)}</> : el;
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
