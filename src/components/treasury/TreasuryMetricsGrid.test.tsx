import { describe, expect, it } from "vitest";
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
});
