import type { VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";

import { PendingDot } from "@/components/nav-link";
import { SiteLink } from "@/components/site/site-link";
import { cn } from "@/lib/utils";

import { buttonStyles } from "./button-styles";

export { buttonStyles } from "./button-styles";

type ButtonLinkProps = ComponentProps<typeof SiteLink> &
  VariantProps<typeof buttonStyles>;

/**
 * A link that looks like a button, with a dot at its end while the next
 * page loads. For actions, use <button> + buttonStyles.
 */
export function ButtonLink({
  variant,
  size,
  className,
  children,
  ...props
}: ButtonLinkProps) {
  return (
    <SiteLink
      className={cn(buttonStyles({ variant, size }), "relative", className)}
      {...props}
    >
      {children}
      {/* In the inline padding, so it never shifts or covers the label. */}
      <PendingDot className="absolute end-2 top-1/2 -translate-y-1/2" />
    </SiteLink>
  );
}
