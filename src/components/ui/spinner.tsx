import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

// Size tokens may also be passed via `variant` for convenience (e.g. <Spinner variant="lg" />).
const sizeTokens = new Set(["sm", "md", "lg"])
const colorTokens = new Set(["default", "primary", "muted"])

const spinnerVariants = cva(
  // `motion-reduce:animate-none` provides a static fallback for users who
  // prefer reduced motion (prefers-reduced-motion). Animation uses CSS spin.
  "inline-block animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none",
  {
    variants: {
      size: {
        sm: "size-4",
        md: "size-6",
        lg: "size-8",
      },
      color: {
        default: "text-current",
        primary: "text-primary",
        muted: "text-muted-foreground",
      },
    },
    defaultVariants: {
      size: "md",
      color: "default",
    },
  }
)

export type SpinnerProps = React.ComponentProps<"span"> & {
  /** Size of the spinner. Defaults to "md". */
  size?: "sm" | "md" | "lg"
  /** Color variant. "default" inherits currentColor. */
  variant?: "sm" | "md" | "lg" | "default" | "primary" | "muted"
  /** Visible-to-assistive-tech label. Defaults to an Arabic-friendly string. */
  label?: string
} & VariantProps<typeof spinnerVariants>

function resolveSize(
  size: SpinnerProps["size"],
  variant: SpinnerProps["variant"]
): "sm" | "md" | "lg" {
  if (size) return size
  if (variant && sizeTokens.has(variant)) return variant as "sm" | "md" | "lg"
  return "md"
}

function resolveColor(
  variant: SpinnerProps["variant"]
): "default" | "primary" | "muted" {
  if (variant && colorTokens.has(variant)) return variant as "default" | "primary" | "muted"
  return "default"
}

function Spinner({
  className,
  size,
  variant,
  label = "جاري التحميل...",
  children,
  ...props
}: SpinnerProps) {
  const ariaLabel =
    (props as { "aria-label"?: string })["aria-label"] ?? label

  const resolvedSize = resolveSize(size, variant)
  const resolvedColor = resolveColor(variant)

  return (
    <span
      {...props}
      role="status"
      aria-label={ariaLabel}
      data-slot="spinner"
      data-size={resolvedSize}
      data-variant={resolvedColor}
      className={cn(
        spinnerVariants({ size: resolvedSize, color: resolvedColor }),
        className
      )}
    >
      <span className="sr-only">{ariaLabel}</span>
      {children}
    </span>
  )
}

export { Spinner, spinnerVariants }