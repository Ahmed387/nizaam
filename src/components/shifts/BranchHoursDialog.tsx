import { BellRing, CalendarClock, Clock } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BranchSchedulesTab } from "@/components/BranchSchedulesTab";
import { ShiftSchedulesTab } from "@/components/ShiftSchedulesTab";
import { RequestExpirySettings } from "@/components/settings/RequestExpirySettings";
import { TransferGraceSetting } from "@/components/settings/TransferGraceSetting";

export type BranchHoursTab = "branch-hours" | "shift-schedules" | "request-expiry";
export const BRANCH_HOURS_TABS: BranchHoursTab[] = ["branch-hours", "shift-schedules", "request-expiry"];

/**
 * «الفروع والورديات» (owner 2026-12-19 «تابت "الفروع والورديات" تتنقل بصفحة الورديات فى قايمة الاجراءات اللى فى الصفحة»):
 * the three parts that were the «الفروع والورديات» group of «الإعدادات», unchanged, now opened from «سجل الورديات» ⋮.
 * Old links `/admin/settings?tab=branch-hours|shift-schedules|request-expiry` land here (Settings.tsx redirects).
 */
export function BranchHoursDialog({ open, onOpenChange, tab, onTab }: {
  open: boolean; onOpenChange: (o: boolean) => void; tab: BranchHoursTab; onTab: (t: BranchHoursTab) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-6xl max-h-[90vh] overflow-y-auto" data-testid="branch-hours-dialog">
        <DialogHeader><DialogTitle>الفروع والورديات</DialogTitle></DialogHeader>
        <Tabs value={tab} onValueChange={(v) => onTab(v as BranchHoursTab)}>
          <TabsList className="flex flex-wrap h-auto">
            <TabsTrigger value="branch-hours"><BellRing className="w-4 h-4 me-1" />مواعيد الفروع والإجازات</TabsTrigger>
            <TabsTrigger value="shift-schedules"><Clock className="w-4 h-4 me-1" />مواعيد الورديات</TabsTrigger>
            <TabsTrigger value="request-expiry"><CalendarClock className="w-4 h-4 me-1" />مدة الطلبات</TabsTrigger>
          </TabsList>
          <TabsContent value="branch-hours" className="mt-4"><BranchSchedulesTab /></TabsContent>
          <TabsContent value="shift-schedules" className="mt-4"><ShiftSchedulesTab /></TabsContent>
          <TabsContent value="request-expiry" className="mt-4 space-y-4"><RequestExpirySettings /><TransferGraceSetting /></TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
