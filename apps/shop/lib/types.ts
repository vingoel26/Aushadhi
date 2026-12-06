// Owner: Vinayak (P4 / typed shop data contracts)
import type { Medicine } from "@sasta/contracts";
export type ShopMedicine = Omit<Medicine, "min_price" | "stores_count"> & {
  barcode: string | null;
};
export type Hours = { weekly: { closed: boolean; from: string; to: string }[] };
export type Store = {
  id: string;
  name: string;
  address: string;
  pincode: string;
  phone: string;
  pharmacist_name: string;
  hours: Hours;
};
export type Batch = {
  id: string;
  medicine_id: string;
  batch_no: string;
  expiry_date: string;
  purchase_price: number;
  selling_price: number;
  mrp: number;
  effective_price: number;
  qty: number;
  brand: string;
  pack_size: string;
  rx_required: boolean;
};
export type CartItem = { medicine: ShopMedicine; qty: number };
export type Invoice = {
  id: string;
  invoice_no: number;
  subtotal: number;
  total: number;
  discount: number;
  gst_total: number;
  payment_mode: string;
  created_at: string;
  receipt: {
    store: {
      name: string;
      address: string;
      phone: string;
      pharmacist_name: string;
      licence_no: string;
      gstin: string | null;
    };
    items: {
      brand: string;
      pack_size: string;
      batch_no: string;
      expiry_date: string;
      qty: number;
      rate: number;
      line_total: number;
    }[];
  } | null;
  items: {
    medicine_id: string;
    qty: number;
    rate: number;
    line_total: number;
  }[];
};
export type Deal = {
  id: string;
  medicine_id: string | null;
  category: string | null;
  discount_pct: number;
  valid_from: string;
  valid_to: string;
};
export type Reservation = {
  id: string;
  medicine_id: string;
  qty: number;
  contact: string;
  status: string;
  expires_at: string;
};
export type Run = (work: () => Promise<void>) => Promise<void>;
