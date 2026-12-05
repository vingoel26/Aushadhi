// Owner: Vinayak (P4 / authenticated Supabase adapter)
import { createClient } from "@supabase/supabase-js";
import type { ShopMedicine } from "./types";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const supabase = url && key ? createClient(url, key) : null;
export function client() {
  if (!supabase)
    throw new Error(
      "Set the Supabase URL and anon key in apps/shop/.env.local.",
    );
  return supabase;
}
export async function rpc<T>(
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await client().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export async function rows<T>(table: string, storeId?: string): Promise<T[]> {
  let request = client().from(table).select("*");
  if (storeId) request = request.eq("store_id", storeId);
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  return data as T[];
}
export function catalog(q = "", ids: string[] = []) {
  return rpc<ShopMedicine[]>("shop_catalog", { q, ids });
}
