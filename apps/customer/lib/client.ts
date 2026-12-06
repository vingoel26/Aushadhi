// Owner: Rohan (P2 / typed RPC, API and development adapter)
import { createClient } from "@supabase/supabase-js";
import {
  LUCKNOW,
  type Medicine,
  type Price,
  type Store,
  type RpcArgs,
} from "@sasta/contracts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const supabase = url && key ? createClient(url, key) : null;

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"}${path}`,
    {
      method: body === undefined ? "GET" : "POST",
      headers:
        body instanceof FormData ? {} : { "Content-Type": "application/json" },
      body:
        body === undefined
          ? undefined
          : body instanceof FormData
            ? body
            : JSON.stringify(body),
    },
  );
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(
      typeof error.detail === "string" ? error.detail : "Request failed",
    );
  }
  return response.json() as Promise<T>;
}

export async function rpc<T>(
  ...[name, args]: {
    [Name in keyof RpcArgs]: [Name, RpcArgs[Name]];
  }[keyof RpcArgs]
): Promise<T> {
  if (!supabase) throw new Error("Configure Supabase to use live data.");
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export type Location = typeof LUCKNOW;
export async function search(
  q: string,
  location: Location,
): Promise<Medicine[]> {
  return rpc("search_medicines", { q, ...location, lim: 100 });
}
export async function categories(): Promise<string[]> {
  const rows = await rpc<{ category: string }[]>("categories", {});
  return rows.map((row) => row.category);
}
export async function prices(
  medicine_id: string,
  location: Location,
): Promise<Price[]> {
  return rpc("medicine_store_prices", { medicine_id, ...location });
}
export async function nearby(location: Location): Promise<Store[]> {
  return rpc("nearby_stores", { ...location });
}
export function ageLabel(
  timestamp: string,
  now = Date.now(),
  lang: "en" | "hi" = "en",
) {
  const time = Date.parse(timestamp);
  if (!Number.isFinite(time))
    return lang === "hi" ? "अपडेट का समय उपलब्ध नहीं" : "Update time unavailable";
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  if (lang === "hi") {
    if (minutes < 1) return "अभी अपडेट हुआ";
    const elapsed = new Intl.RelativeTimeFormat("hi", { numeric: "always" });
    return `अपडेट: ${minutes < 60 ? elapsed.format(-minutes, "minutes") : elapsed.format(-Math.floor(minutes / 60), "hours")}`;
  }
  return minutes < 1
    ? "Updated just now"
    : `Updated ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr`} ago`;
}
