import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import { cn } from "@/lib/utils";
import { confirmAlert } from "@/components/ConfirmDialog";
import { isDirtyingClick, isDirtyingInput, isUserEvent, CLOSE_TITLE, CLOSE_MESSAGE, CLOSE_GO, CLOSE_STAY } from "@/lib/dialogCloseGuard";

const Dialog = DialogPrimitive.Root;

const DialogTrigger = DialogPrimitive.Trigger;

const DialogPortal = DialogPrimitive.Portal;

/**
 * «هل تريد إغلاق النافذة؟» (owner 2026-12-05): a dialog in which the person typed or chose something does not close
 * silently on a click outside it, Escape, the ✕ or a <DialogClose> — it asks first. Closing it from the code (after a
 * save, or an explicit «إلغاء» that calls onOpenChange(false)) never asks. `guardClose={false}` turns it off.
 */
type GuardCtx = { isDirty: () => boolean; requestClose: () => void };
const DialogGuardContext = React.createContext<GuardCtx | null>(null);

const DialogClose = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Close>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Close>
>(({ onClick, ...props }, ref) => {
  const guard = React.useContext(DialogGuardContext);
  return (
    <DialogPrimitive.Close
      ref={ref}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || !guard || !guard.isDirty()) return;
        e.preventDefault();
        guard.requestClose();
      }}
      {...props}
    />
  );
});
DialogClose.displayName = DialogPrimitive.Close.displayName;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

type DialogContentProps = React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  overlayClassName?: string;
  /** ask before closing a dialog with unsaved input (default true) */
  guardClose?: boolean;
};

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(({ className, overlayClassName, children, guardClose = true, onInteractOutside, onEscapeKeyDown, onInputCapture, onChangeCapture, onClickCapture, onPointerUpCapture, ...props }, ref) => {
  const dirty = React.useRef(false);
  const asking = React.useRef(false);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const isDirty = React.useCallback(() => guardClose && dirty.current, [guardClose]);
  const requestClose = React.useCallback(() => {
    if (asking.current) return;
    asking.current = true;
    void confirmAlert({ title: CLOSE_TITLE, description: CLOSE_MESSAGE, confirmLabel: CLOSE_GO, cancelLabel: CLOSE_STAY, tone: "warning" })
      .then((ok) => {
        if (!ok) return;
        dirty.current = false;
        closeRef.current?.click();
      })
      .finally(() => { asking.current = false; });
  }, []);
  const guard = React.useMemo(() => ({ isDirty, requestClose }), [isDirty, requestClose]);
  const onInput = (e: React.SyntheticEvent) => {
    if (isUserEvent(e.nativeEvent) && isDirtyingInput(e.target as Element)) dirty.current = true;
  };
  const onPick = (e: React.SyntheticEvent) => {
    if (isUserEvent(e.nativeEvent) && isDirtyingClick(e.target as Element)) dirty.current = true;
  };
  return (
  <DialogPortal>
    <DialogOverlay className={overlayClassName} />
    <DialogPrimitive.Content
      ref={ref}
      data-close-guard={guardClose ? "on" : "off"}
      onInputCapture={(e) => { onInputCapture?.(e); onInput(e); }}
      onChangeCapture={(e) => { onChangeCapture?.(e); onInput(e); }}
      onClickCapture={(e) => { onClickCapture?.(e); onPick(e); }}
      onPointerUpCapture={(e) => { onPointerUpCapture?.(e); onPick(e); }}
      onInteractOutside={(e) => {
        onInteractOutside?.(e);
        if (e.defaultPrevented) return;
        // a page raised BY this dialog — «راجع قبل التنفيذ» or a confirmation («متأكد؟») — is not outside it: a click
        // there never closes the dialog and never asks (owner 2026-12-12: «تأكيد وتنفيذ» asked «هل تريد إغلاق النافذة؟»)
        if ((e.target as Element | null)?.closest?.("[data-review-host], [data-confirm-host]")) { e.preventDefault(); return; }
        if (!isDirty()) return;
        e.preventDefault();
        if (asking.current) return;
        if ((e.detail?.originalEvent as Event | undefined)?.type === "pointerdown") requestClose();
      }}
      onEscapeKeyDown={(e) => {
        onEscapeKeyDown?.(e);
        if (e.defaultPrevented || !isDirty()) return;
        e.preventDefault();
        requestClose();
      }}
      className={cn(
        "fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 border bg-background p-6 shadow-lg duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:rounded-lg",
        className,
      )}
      {...props}
    >
      <DialogGuardContext.Provider value={guard}>{children}</DialogGuardContext.Provider>
      <DialogPrimitive.Close ref={closeRef} tabIndex={-1} aria-hidden="true" className="hidden" data-close-guard-target="" />
      <button
        type="button"
        data-testid="dialog-x"
        onClick={() => (isDirty() ? requestClose() : closeRef.current?.click())}
        className="absolute end-4 top-4 h-8 w-8 inline-flex items-center justify-center rounded-full border bg-muted/60 text-muted-foreground backdrop-blur-sm transition-all hover:bg-destructive hover:text-destructive-foreground hover:border-destructive focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none">
        <X className="h-4 w-4" />
        <span className="sr-only">إغلاق</span>
      </button>
    </DialogPrimitive.Content>
  </DialogPortal>
  );
});
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div data-dlg-header="" className={cn("flex flex-col space-y-1.5 text-start pe-12", className)} {...props} />
);
DialogHeader.displayName = "DialogHeader";

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div data-dlg-footer="" className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} {...props} />
);
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("text-lg font-semibold leading-none tracking-tight", className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn("text-sm text-muted-foreground", className)} {...props} />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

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
};
