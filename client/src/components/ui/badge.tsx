import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        // 2026-11-23：默认/危险两个实底改走项目的"实心底 + 白字"令牌，与下方
        // success/warning 同一写法。bg-primary / bg-destructive 是鲜色（线条、淡底、
        // 焦点环共用），深色主题下配白字对比度不足（4.46 / 3.76），axe 会报。
        default:
          "border-transparent bg-[var(--primary-solid)] text-[var(--solid-foreground)] hover:bg-[color-mix(in_srgb,var(--primary-solid)_90%,var(--solid-shade))]",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          "border-transparent bg-[var(--status-danger-solid)] text-[var(--solid-foreground)] hover:bg-[color-mix(in_srgb,var(--status-danger-solid)_90%,var(--solid-shade))]",
        outline: "text-foreground",
        success:
          "border-transparent bg-[var(--status-success-solid)] text-[var(--solid-foreground)] hover:bg-[color-mix(in_srgb,var(--status-success-solid)_90%,var(--solid-shade))]",
        warning:
          "border-transparent bg-[var(--status-warning-solid)] text-[var(--solid-foreground)] hover:bg-[color-mix(in_srgb,var(--status-warning-solid)_90%,var(--solid-shade))]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  )
}

export { Badge, badgeVariants }