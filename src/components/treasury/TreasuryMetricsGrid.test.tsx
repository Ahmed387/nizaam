import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Wallet } from "lucide-react";
import { TreasuryMetricsGrid } from "./TreasuryMetricsGrid";

const channels = [
  { method: "cash", label: "الكاش", icon: Wallet, color: "x" },
  { method: "vodafone", label: "فودافون", icon: Wallet, color: "x" },
];
const vessels = [{ value: "cash", label: "الكاش", balance: 1000 }, { value: "vodafone", label: "فودافون", balance: 250 }];
const setup = () => render(<TreasuryMetricsGrid cumulativeBalance={1250} periodRows={[]} channels={channels} showChannels={false} vesselBalances={vessels} onPick={() => {}} />);

describe("كارت رصيد الخزينة — سهم الأوعية", () => {
  it("الافتراضي: الكاش (الدرج) فقط", () => {
    setup();
    expect(screen.getByTestId("card-balance").textContent).toContain("رصيد الخزينة — الكاش (الدرج)");
    expect(screen.getByTestId("card-balance").textContent).toContain("1,000");
  });
  it("«جميع الأوعية» تجمع الكل، وتحديد وعاءين يجمعهما", () => {
    setup();
    fireEvent.click(screen.getByTestId("balance-vessels"));
    fireEvent.click(screen.getByTestId("balance-vessel-all").querySelector("button")!);
    expect(screen.getByTestId("card-balance").textContent).toContain("كل الأوعية");
    expect(screen.getByTestId("card-balance").textContent).toContain("1,250");
  });

  it("الضغط على سطر الرصيد يفتح الأوعية بس، وقفل القائمة ما ينزّلش للحركات (فيديو المالك 2026-12-03)", () => {
    const onPick = vi.fn();
    render(<TreasuryMetricsGrid cumulativeBalance={1250} periodRows={[]} channels={channels} showChannels={false} vesselBalances={vessels} onPick={onPick} />);
    const trigger = screen.getByTestId("balance-vessels");
    expect(trigger.textContent).toContain("رصيد الخزينة"); // the whole title line is the button
    fireEvent.click(trigger);
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("card-balance")); // the click that closes the list
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }); // the list closes
    expect(screen.queryByTestId("balance-vessel-all")).toBeNull();
    fireEvent.click(screen.getByTestId("card-balance")); // right after closing: still swallowed
    expect(onPick).not.toHaveBeenCalled();
    const now = Date.now();
    const spy = vi.spyOn(Date, "now").mockReturnValue(now + 1000);
    fireEvent.click(screen.getByTestId("card-balance")); // later, a real click on the card
    expect(onPick).toHaveBeenCalledWith({ kind: "balance" });
    spy.mockRestore();
  });
});
