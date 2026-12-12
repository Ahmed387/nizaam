import { describe, it, expect } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { Dialog, DialogContent, DialogTitle, DialogClose } from "./dialog";
import { ConfirmDialogHost, confirmAlert } from "@/components/ConfirmDialog";
import { isDirtyingClick, isDirtyingInput } from "@/lib/dialogCloseGuard";

function Harness({ guard = true }: { guard?: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <ConfirmDialogHost />
      <div data-testid="state">{open ? "open" : "closed"}</div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent guardClose={guard}>
          <DialogTitle>سند قبض جديد</DialogTitle>
          <textarea data-testid="notes" />
          <input data-testid="search" placeholder="ابحث باسم الصنف" />
          <DialogClose data-testid="close-btn">رجوع</DialogClose>
          <button data-testid="cancel" onClick={() => setOpen(false)}>إلغاء</button>
          <button data-testid="ask" onClick={async () => { (window as any).__answer = await confirmAlert({ title: "متأكد؟", confirmLabel: "نعم", cancelLabel: "لا" }); }}>اسأل</button>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** a real keystroke: jsdom marks events made by fireEvent as untrusted, so pretend it came from the person */
function typeInto(el: HTMLElement, value: string) {
  (el as HTMLTextAreaElement).value = value;
  const ev = new Event("input", { bubbles: true });
  (ev as Event & { nizamUser?: boolean }).nizamUser = true;
  el.dispatchEvent(ev);
}

const outside = () => {
  fireEvent.pointerDown(document.body);
};

describe("dialog close guard", () => {
  it("closes silently on Escape when nothing was entered", () => {
    render(<Harness />);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.getByTestId("state").textContent).toBe("closed");
    expect(screen.queryByTestId("confirm-dialog")).toBeNull();
  });

  it("asks before closing on Escape after typing, «البقاء» keeps it open, «الإغلاق دون حفظ» closes", async () => {
    render(<Harness />);
    typeInto(screen.getByTestId("notes"), "wqe");
    fireEvent.keyDown(screen.getByTestId("notes"), { key: "Escape" });
    expect(screen.getByTestId("confirm-dialog")).toBeTruthy();
    expect(screen.getByText("هل تريد إغلاق النافذة؟")).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText("البقاء في النافذة")); });
    expect(screen.getByTestId("state").textContent).toBe("open");

    fireEvent.click(screen.getByTestId("dialog-x"));
    await act(async () => { fireEvent.click(screen.getByText("الإغلاق دون حفظ")); });
    expect(screen.getByTestId("state").textContent).toBe("closed");
  });

  it("a click outside with nothing entered still closes (as before)", async () => {
    render(<Harness />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); outside(); });
    expect(screen.getByTestId("state").textContent).toBe("closed");
  });

  it("asks on a click outside after typing", async () => {
    render(<Harness />);
    typeInto(screen.getByTestId("notes"), "x");
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); outside(); });
    expect(screen.getByTestId("state").textContent).toBe("open");
    expect(screen.getByTestId("confirm-dialog")).toBeTruthy();
  });

  it("guards a <DialogClose> inside the dialog too", async () => {
    render(<Harness />);
    typeInto(screen.getByTestId("notes"), "x");
    fireEvent.click(screen.getByTestId("close-btn"));
    expect(screen.getByTestId("state").textContent).toBe("open");
    expect(screen.getByTestId("confirm-dialog")).toBeTruthy();
  });

  it("a confirmation raised from inside a dirty dialog answers normally (its click is not «outside»)", async () => {
    render(<Harness />);
    typeInto(screen.getByTestId("notes"), "x");
    await act(async () => { fireEvent.click(screen.getByTestId("ask")); });
    expect(screen.getByText("متأكد؟")).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); fireEvent.pointerDown(screen.getByText("نعم")); fireEvent.click(screen.getByText("نعم")); });
    expect((window as any).__answer).toBe(true);
    expect(screen.queryByText("هل تريد إغلاق النافذة؟")).toBeNull();
    expect(screen.getByTestId("state").textContent).toBe("open");
  });

  // owner 2026-12-12 (screenshot): «تأكيد وتنفيذ» on «راجع قبل التنفيذ» asked «هل تريد إغلاق النافذة؟» — the review page is
  // raised BY the window, a click on it is not a click outside
  it("a click on the review page of a dirty dialog neither asks nor closes it", async () => {
    render(<Harness />);
    typeInto(screen.getByTestId("notes"), "x");
    const host = document.createElement("div"); host.setAttribute("data-review-host", "");
    const btn = document.createElement("button"); host.appendChild(btn); document.body.appendChild(host);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); fireEvent.pointerDown(btn); });
    expect(screen.queryByText("هل تريد إغلاق النافذة؟")).toBeNull();
    expect(screen.getByTestId("state").textContent).toBe("open");
    host.remove();
  });

  it("a click on the review page of a dialog with nothing typed does not close it either", async () => {
    render(<Harness />);
    const host = document.createElement("div"); host.setAttribute("data-review-host", "");
    const btn = document.createElement("button"); host.appendChild(btn); document.body.appendChild(host);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); fireEvent.pointerDown(btn); });
    expect(screen.getByTestId("state").textContent).toBe("open");
    host.remove();
  });

  it("an explicit «إلغاء» (code closing it) never asks", () => {
    render(<Harness />);
    typeInto(screen.getByTestId("notes"), "x");
    fireEvent.click(screen.getByTestId("cancel"));
    expect(screen.getByTestId("state").textContent).toBe("closed");
  });

  it("typing in a search box is not data to lose", () => {
    render(<Harness />);
    typeInto(screen.getByTestId("search"), "ثلاجة");
    fireEvent.keyDown(screen.getByTestId("search"), { key: "Escape" });
    expect(screen.getByTestId("state").textContent).toBe("closed");
  });

  it("guardClose={false} turns it off", () => {
    render(<Harness guard={false} />);
    typeInto(screen.getByTestId("notes"), "x");
    fireEvent.click(screen.getByTestId("dialog-x"));
    expect(screen.getByTestId("state").textContent).toBe("closed");
  });

  it("values the screen sets by itself (untrusted events) do not count", () => {
    render(<Harness />);
    const el = screen.getByTestId("notes") as HTMLTextAreaElement;
    el.value = "auto";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    fireEvent.click(screen.getByTestId("dialog-x"));
    expect(screen.getByTestId("state").textContent).toBe("closed");
  });
});

describe("what counts as entered data", () => {
  it("inputs, but not search boxes or [data-no-dirty]", () => {
    document.body.innerHTML = `
      <textarea id="a"></textarea><input id="b" type="search"/><input id="c" placeholder="بحث..."/>
      <div data-no-dirty><input id="d"/></div><input id="e" type="number"/><button id="f">x</button>`;
    const q = (id: string) => document.getElementById(id);
    expect(isDirtyingInput(q("a"))).toBe(true);
    expect(isDirtyingInput(q("b"))).toBe(false);
    expect(isDirtyingInput(q("c"))).toBe(false);
    expect(isDirtyingInput(q("d"))).toBe(false);
    expect(isDirtyingInput(q("e"))).toBe(true);
    expect(isDirtyingInput(q("f"))).toBe(false);
  });
  it("choosing an option / checkbox / day, not a plain button", () => {
    document.body.innerHTML = `
      <div role="option" id="o"><span id="o2">نقدي</span></div><button role="checkbox" id="c"></button>
      <button name="day" id="d">5</button><button id="b">حفظ</button><button role="combobox" id="t"></button>`;
    const q = (id: string) => document.getElementById(id);
    expect(isDirtyingClick(q("o2"))).toBe(true);
    expect(isDirtyingClick(q("c"))).toBe(true);
    expect(isDirtyingClick(q("d"))).toBe(true);
    expect(isDirtyingClick(q("b"))).toBe(false);
    expect(isDirtyingClick(q("t"))).toBe(false);
  });
});
