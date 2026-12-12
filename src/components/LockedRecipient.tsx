import { Lock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { FieldHint } from "@/components/forms/Field";
import { useAuthMaybe } from "@/contexts/AuthContext";

/** Canonical name of the signed-in user used as «المستلم» on new documents. */
export function useCurrentUserName(): string {
  // outside the auth provider (a stand-alone render) there is no user yet: an empty name, never a reload
  const a = useAuthMaybe();
  return (a?.profile?.name || (a?.user?.user_metadata as any)?.name || a?.user?.email || "").trim();
}

/** Read-only recipient field — cannot be cleared or edited. */
export function LockedRecipientInput({ value, className = "" }: { value: string; className?: string }) {
  return (
    <div className={className}>
      <div className="relative">
        <Input value={value} readOnly disabled tabIndex={-1} aria-readonly
          className="bg-muted cursor-not-allowed select-none pl-8" />
        <Lock className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
      </div>
      <FieldHint><span className="inline-flex items-center gap-1"><Lock className="w-3 h-3" /> المستلم مقيد بحساب المستخدم الحالي</span></FieldHint>
    </div>
  );
}
