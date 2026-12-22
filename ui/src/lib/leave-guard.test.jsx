import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { useLeaveGuard, whenFree } from "./leave-guard.js";

function Guard({ locked }) {
  useLeaveGuard(locked);
  return null;
}

it("calls at once when nothing is held, and else once when the lock ends", async () => {
  const then = vi.fn();
  whenFree(then);
  expect(then).toHaveBeenCalledTimes(1);

  const host = document.body.appendChild(document.createElement("div"));
  await act(() => render(<Guard locked />, host));
  whenFree(then);
  whenFree(then);
  expect(then).toHaveBeenCalledTimes(1);

  await act(() => render(<Guard locked={false} />, host));
  await Promise.resolve();
  expect(then).toHaveBeenCalledTimes(2);
  render(null, host);
});
