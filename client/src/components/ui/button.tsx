import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"
import "./button.css"

// 2026-11-23（I24 第三批）：外观（底色 / 文字色 / 描边 / 内边距 / 圆角 / 字号）由
// button.css 的 .ui-btn--* 用项目令牌显式重置——<button> 上的同类工具类会被 index.css
// 未分层的 button{} 压掉，原先的 bg-blue-600 / text-white / border-2 一条都没生效。
// 这里只保留布局、过渡与焦点环；variant / size 同时落到类名与 data 属性。
const buttonVariants = cva(
  "ui-btn inline-flex items-center justify-center whitespace-nowrap transition-all duration-200 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 min-h-[40px] relative overflow-hidden",
  {
    variants: {
      variant: {
        default: "ui-btn--default focus-visible:ring-primary",
        destructive: "ui-btn--destructive focus-visible:ring-destructive",
        outline: "ui-btn--outline",
        secondary: "ui-btn--secondary",
        ghost: "ui-btn--ghost",
        link: "ui-btn--link",
      },
      size: {
        default: "h-10",
        sm: "ui-btn--sm h-9",
        lg: "ui-btn--lg h-11",
        icon: "ui-btn--icon h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "default", asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        data-variant={variant}
        data-size={size}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants }