import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { EditSaveSection, LineNumberInput, SaveButtons } from "./InvoiceScreen";

/** A line box + the save buttons, as on the invoice screens: the save reads the quantity the screen holds. */
function Screen({ seen, edit }: { seen: (qty: number) => void; edit?: boolean }) {
  const [qty, setQty] = useState(1);
  return (
    <div>
      <LineNumberInput label="كمية غسالة" integer min={1} value={qty} onCommit={setQty} />
      {/* the list above the button grows once the quantity changes, like «قبل ← بعد» */}
      {qty !== 1 && <div>كمية «غسالة»: 1 ← {qty}</div>}
      {edit
        ? <EditSaveSection changes={qty !== 1 ? [`كمية: 1 ← ${qty}`] : []} direct onSave={() => seen(qty)} onCancel={() => {}} />
        : <SaveButtons tone="green" onSave={() => seen(qty)} onSaveNew={() => {}} />}
    </div>
  );
}

describe("saving right after typing a quantity (owner 2026-12-12 «كل حاجة شغالة»)", () => {
  it("«حفظ الفاتورة» saves the number still being typed, not the old one", async () => {
    const seen = vi.fn();
    render(<Screen seen={seen} />);
    const box = screen.getByLabelText("كمية غسالة") as HTMLInputElement;
    box.focus();
    fireEvent.change(box, { target: { value: "5" } });
    const save = screen.getByTestId("save-invoice");
    // the press keeps the focus in the box (nothing moves under the pointer before the click lands)
    expect(fireEvent.mouseDown(save)).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(seen).toHaveBeenCalledWith(5));
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("«حفظ التعديلات» on an edit screen does the same", async () => {
    const seen = vi.fn();
    render(<Screen seen={seen} edit />);
    const box = screen.getByLabelText("كمية غسالة") as HTMLInputElement;
    box.focus();
    fireEvent.change(box, { target: { value: "3" } });
    fireEvent.mouseDown(screen.getByTestId("save-invoice"));
    fireEvent.click(screen.getByTestId("save-invoice"));
    await waitFor(() => expect(seen).toHaveBeenCalledWith(3));
    expect(screen.getByTestId("edit-changes").textContent).toContain("1 ← 3");
  });

  it("with nothing typed the save runs as before", async () => {
    const seen = vi.fn();
    render(<Screen seen={seen} />);
    fireEvent.click(screen.getByTestId("save-invoice"));
    await waitFor(() => expect(seen).toHaveBeenCalledWith(1));
  });
});
