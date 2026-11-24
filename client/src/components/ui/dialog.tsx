import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { useTranslation } from "react-i18next"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"
import { PortalThemeProvider } from "../PortalThemeProvider"
import "./dialog.css"

const Dialog = DialogPrimitive.Root

const DialogTrigger = DialogPrimitive.Trigger

const DialogPortal = DialogPrimitive.Portal

const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-black/50 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

/** 焦点落进弹窗时，如果被贴底的操作区盖住，就把它滚到操作区上方。
 *  浏览器只看控件在不在滚动视口里，不知道下面有一块操作区：控件整个在视口内、却在操作区
 *  下面时，它不会滚动（使用者条件下「新增需求」的描述框）。样式里的 scroll-padding 只在
 *  浏览器决定要滚的时候才起作用，所以这里兜底。 */
function keepFocusAboveFooter(event: React.FocusEvent<HTMLElement>) {
  const dialog = event.currentTarget
  const footer = dialog.querySelector<HTMLElement>('.dialog-footer')
  const target = event.target
  if (!footer || !(target instanceof HTMLElement) || footer.contains(target)) return
  if (dialog.scrollHeight <= dialog.clientHeight + 1) return
  const covered = target.getBoundingClientRect().bottom - footer.getBoundingClientRect().top
  if (covered > -8) dialog.scrollTop += covered + 8
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>
>(({ className, children, style, onFocus, ...props }, ref) => {
  const { t } = useTranslation()
  // 弹窗高度契约（2026-11-24，台账 I33）：内容超过视口时弹窗自己滚动，底部操作区贴底
  // （.dialog-content / .dialog-footer，见 dialog.css）。贴底的底色要盖住下方滚过的内容，
  // 所以背景色统一经 --dialog-bg 流转：调用方传了 backgroundColor 就用它，否则取默认底色。
  const { backgroundColor, ...restStyle } = (style ?? {}) as React.CSSProperties
  return (
  <DialogPortal>
    <DialogOverlay />
    <PortalThemeProvider>
      <DialogPrimitive.Content
        ref={ref}
        // Radix 1.1.x 不输出 aria-modal（隔离走 hideOthers）；读屏显式声明模态语义
        aria-modal="true"
        className={cn(
          "dialog-content fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%]",
          "p-6 border border-border shadow-lg duration-200",
          "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
          "data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
          "data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%]",
          "data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%]",
          "sm:rounded-lg",
          className
        )}
        style={
          {
            '--dialog-bg': backgroundColor ?? 'hsl(var(--background))',
            backgroundColor: 'var(--dialog-bg)',
            color: 'hsl(var(--foreground))',
            ...restStyle,
          } as React.CSSProperties
        }
        onFocus={(event) => {
          keepFocusAboveFooter(event)
          onFocus?.(event)
        }}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="dialog-close-btn">
          <X className="h-4 w-4" />
          <span className="sr-only">{t('common:close')}</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </PortalThemeProvider>
  </DialogPortal>
  )
})
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col space-y-1.5 text-center sm:text-left",
      className
    )}
    {...props}
  />
)
DialogHeader.displayName = "DialogHeader"

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "dialog-footer flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
      className
    )}
    {...props}
  />
)
DialogFooter.displayName = "DialogFooter"

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      "text-lg font-semibold leading-none tracking-tight",
      className
    )}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}