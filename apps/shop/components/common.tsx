// Owner: Vinayak (P4 / accessible bilingual form controls)
import type { InputHTMLAttributes } from "react";
export function Field({
  label,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label>
      {label}
      <input required {...props} />
    </label>
  );
}
export function data(form: HTMLFormElement) {
  return Object.fromEntries(new FormData(form).entries()) as Record<
    string,
    string
  >;
}
export const money = (value: number) => `₹${Number(value).toFixed(2)}`;
