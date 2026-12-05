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
export const demo =
  process.env.NODE_ENV !== "production" &&
  process.env.NEXT_PUBLIC_USE_MOCKS !== "0";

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
async function fixtures() {
  if (!demo) throw new Error("Demo fixtures unavailable in production");
  return (await import("@sasta/contracts/fixtures")).default;
}
export async function search(
  q: string,
  location: Location,
): Promise<Medicine[]> {
  if (!demo) return rpc("search_medicines", { q, ...location, lim: 100 });
  const data = await fixtures();
  const term = q.trim().toLowerCase();
  return data.medicines.filter((m) =>
    `${m.brand} ${m.generic_name} ${m.category}`.toLowerCase().includes(term),
  );
}
export async function categories(): Promise<string[]> {
  if (!demo) {
    const rows = await rpc<{ category: string }[]>("categories", {});
    return rows.map((row) => row.category);
  }
  return [
    ...new Set(
      (await fixtures()).medicines.map((medicine) => medicine.category),
    ),
  ].sort();
}
export async function prices(
  medicine_id: string,
  location: Location,
): Promise<Price[]> {
  if (!demo) return rpc("medicine_store_prices", { medicine_id, ...location });
  const data = await fixtures();
  const localStores = new Map(
    (await nearby(location)).map((store) => [store.store_id, store]),
  );
  return data.offers.flatMap((o) => {
    const store = localStores.get(data.stores[o.store].store_id);
    if (!store || data.medicines[o.medicine].medicine_id !== medicine_id)
      return [];
    return [
      {
        ...store,
        medicine_id,
        price: o.price,
        mrp: data.medicines[o.medicine].mrp,
        availability: o.qty <= 5 ? ("low" as const) : ("in_stock" as const),
        updated_at: "2026-01-01T00:00:00Z",
        deals: [],
      },
    ];
  });
}
export async function nearby(location: Location): Promise<Store[]> {
  if (!demo) return rpc("nearby_stores", { ...location });
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  return ((await fixtures()).stores as Store[])
    .map((store) => {
      const a =
        Math.sin(radians(store.lat - location.lat) / 2) ** 2 +
        Math.cos(radians(location.lat)) *
          Math.cos(radians(store.lat)) *
          Math.sin(radians(store.lng - location.lng) / 2) ** 2;
      return {
        ...store,
        distance_km: 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, a))),
      };
    })
    .filter((store) => store.distance_km <= location.radius_km)
    .sort((left, right) => left.distance_km - right.distance_km);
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
