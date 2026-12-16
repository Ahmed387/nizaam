import { useEffect, useState } from "react";
import { confirmLeave } from "@/lib/leaveGuard";
import { Bell, Check, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { formatDateTime } from "@/lib/format";
import { toast } from "sonner";

interface Notification {
  id: string;
  title: string;
  body: string | null;
  type: string;
  link: string | null;
  related_entity?: string | null;
  related_entity_id?: string | null;
  is_read: boolean;
  created_at: string;
}

/**
 * Where a notification opens: an e-invoice opens that invoice's own page (owner 2026-11-15), else its link.
 * The platform owner (super admin with no company role) only ever opens platform pages (/super/...):
 * a company link would drop him into that company (owner 2026-12-16, migration 0391).
 */
export function notificationTarget(
  n: Pick<Notification, "link" | "related_entity" | "related_entity_id">,
  opts?: { platformOwner?: boolean },
): string | null {
  const target = n.related_entity === "eta_documents" && n.related_entity_id
    ? `/admin/eta-invoices/${encodeURIComponent(n.related_entity_id)}`
    : n.link;
  if (opts?.platformOwner && target && !target.startsWith("/super")) return null;
  return target;
}

/** A super admin who is not also a member of a company (only role = super_admin). */
export function isPlatformOwnerOnly(roles: readonly string[]): boolean {
  return roles.includes("super_admin") && roles.every((r) => r === "super_admin");
}

export function NotificationBell() {
  const { user, roles } = useAuth();
  const nav = useNavigate();
  const platformOwner = isPlatformOwnerOnly(roles ?? []);
  const [items, setItems] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);

  const load = async () => {
    if (!user) return;
    const { data } = await supabase
      .from("notifications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20);
    setItems((data ?? []) as any);
  };

  useEffect(() => {
    if (!user) return;
    load();
    const ch = supabase
      .channel(`notif-${user.id}-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` },
        load
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [user?.id]);

  const unread = items.filter((n) => !n.is_read).length;

  const markRead = async (id: string) => {
    await supabase.from("notifications").update({ is_read: true }).eq("id", id);
  };
  const markAllRead = async () => {
    if (!user) return;
    await supabase.from("notifications").update({ is_read: true }).eq("user_id", user.id).eq("is_read", false);
  };
  const remove = async (id: string) => {
    await supabase.from("notifications").delete().eq("id", id);
  };
  const clearAll = async () => {
    if (!user || items.length === 0) return;
    setItems([]);
    const { error } = await supabase.from("notifications").delete().eq("user_id", user.id);
    if (error) {
      toast.error(error.message);
      load();
      return;
    }
    toast.success("تم مسح كافة الإشعارات بنجاح");
  };

  const onClick = async (n: Notification) => {
    if (!n.is_read) await markRead(n.id);
    setOpen(false);
    const target = notificationTarget(n, { platformOwner });
    if (target) void confirmLeave().then((ok) => { if (ok) nav(target); });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className="relative p-2 rounded-lg hover:bg-sidebar-accent" aria-label="الإشعارات">
          <Bell className="w-5 h-5" />
          {unread > 0 && (
            <span className="absolute -top-0.5 -left-0.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between p-3 border-b border-border">
          <div className="font-bold text-sm">الإشعارات</div>
          <div className="flex items-center gap-1">
            {unread > 0 && (
              <Button variant="ghost" size="sm" className="text-xs h-7" onClick={markAllRead}>
                <Check className="w-3 h-3 ml-1" /> تعليم الكل كمقروء
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={items.length === 0}
              onClick={clearAll}
              className="text-xs text-destructive hover:text-destructive/80 h-7 flex items-center gap-1 transition-colors disabled:opacity-50"
            >
              <Trash2 className="w-3 h-3" /> حذف الكل
            </Button>
          </div>
        </div>
        <div className="max-h-96 overflow-y-auto">
          {items.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">لا توجد إشعارات جديدة</div>
          ) : (
            items.map((n) => (
              <div
                key={n.id}
                className={`p-3 border-b border-border hover:bg-surface-2 cursor-pointer transition ${!n.is_read ? "bg-primary/5" : ""}`}
                onClick={() => onClick(n)}
              >
                <div className="flex items-start gap-2">
                  {!n.is_read && <span className="w-2 h-2 rounded-full bg-primary mt-1.5 shrink-0" />}
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-sm">{n.title}</div>
                    {n.body && <div className="text-xs text-muted-foreground mt-0.5 whitespace-pre-line">{n.body}</div>}
                    <div className="text-[10px] text-muted-foreground mt-1">{formatDateTime(n.created_at)}</div>
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); remove(n.id); }}
                    className="text-muted-foreground hover:text-destructive p-1"
                    aria-label="حذف"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
