import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useDialogInteraction } from "./use-dialog-interaction";
function Fixture({ close, busy = false }: { close: () => void; busy?: boolean }) {
  const ref = useDialogInteraction(close, busy);
  return <div ref={ref} tabIndex={-1} role="dialog"><button>First</button><input aria-label="Message" /><button>Last</button></div>;
}
it("locks underlying scrolling and restores focus and overflow on dismissal", () => {
  const opener = document.createElement("button"); document.body.append(opener); opener.focus();
  document.body.style.overflow = "auto";
  const view = render(<Fixture close={vi.fn()} />);
  expect(document.body.style.overflow).toBe("hidden");
  expect(screen.getByRole("button", { name: "First" })).toHaveFocus();
  view.unmount();
  expect(document.body.style.overflow).toBe("auto"); expect(opener).toHaveFocus();
  opener.remove(); document.body.style.overflow = "";
});
it("keeps tab focus inside and respects busy state for Escape", () => {
  const close = vi.fn(); const view = render(<Fixture close={close} busy />);
  fireEvent.keyDown(document, { key: "Escape" }); expect(close).not.toHaveBeenCalled();
  const last = screen.getByRole("button", { name: "Last" }); last.focus();
  fireEvent.keyDown(document, { key: "Tab" }); expect(screen.getByRole("button", { name: "First" })).toHaveFocus();
  fireEvent.keyDown(document, { key: "Tab", shiftKey: true }); expect(last).toHaveFocus();
  view.rerender(<Fixture close={close} />);
  fireEvent.keyDown(document, { key: "Escape" }); expect(close).toHaveBeenCalledTimes(1);
});
