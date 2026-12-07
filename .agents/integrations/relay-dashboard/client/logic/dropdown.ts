// Dropdown open state (spec R156 ②): a press on the button flips it; choosing an option closes it.

export type DropdownEvent = "toggle" | "pick";

/** An option press (R156 ②): hands the id to `onChange`, then closes the list. */
export function pickOption(id: string, onChange: (id: string) => void, send: (event: DropdownEvent) => void): void {
  onChange(id);
  send("pick");
}

export const nextOpen = (open: boolean, event: DropdownEvent): boolean => (event === "toggle" ? !open : false);
