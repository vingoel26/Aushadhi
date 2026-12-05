// Owner: Vinayak (P4 / authenticated shop shell and store-isolated workflows)
"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { catalog, client, rows, rpc, supabase } from "../../lib/client";
import type {
  Batch,
  Deal,
  Invoice,
  Reservation,
  Run,
  ShopMedicine,
  Store,
} from "../../lib/types";
import { data, Field } from "../../components/common";
import { Checkout, Receipt } from "../../components/checkout";
import { Profile } from "../../components/profile";
import { Inventory } from "../../components/inventory";
import { CsvImport } from "../../components/csv-import";
import { Deals } from "../../components/deals";
import { History, Pickups } from "../../components/history";

export default function Shop() {
  const [session, setSession] = useState<Session | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreId] = useState("");
  const [tab, setTab] = useState("Inventory");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const authEpoch = useRef(0);
  const authUser = useRef<string | undefined>(undefined);
  const run: Run = useCallback(async (work) => {
    if (working.current) return;
    const epoch = authEpoch.current;
    working.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
      if (epoch === authEpoch.current)
        setMessage("Saved / loaded successfully · सफल");
    } catch (e) {
      if (epoch === authEpoch.current)
        setError(
          e instanceof Error ? e.message : "Request failed / अनुरोध विफल",
        );
    } finally {
      working.current = false;
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (!supabase) return;
    const { data: listener } = supabase.auth.onAuthStateChange((_, value) => {
      if (authUser.current !== value?.user.id) {
        authUser.current = value?.user.id;
        authEpoch.current++;
        setStores([]);
        setStoreId("");
        setError("");
        setMessage("");
      }
      setSession(value);
    });
    return () => listener.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    let active = true;
    if (session)
      rows<Store>("stores")
        .then((list) => {
          if (active) {
            setStores(list);
            setStoreId((id) =>
              list.some((s) => s.id === id) ? id : list[0]?.id || "",
            );
          }
        })
        .catch((e: Error) => {
          if (active) setError(e.message);
        });
    return () => {
      active = false;
    };
  }, [session?.user.id]); // session refreshes do not discard the active cart
  async function saved(id: string) {
    setStores(await rows<Store>("stores"));
    setStoreId(id);
    setTab("Inventory");
  }
  return (
    <main>
      <header>
        <h1>
          Sasta Dawa <small>Shop / दुकान</small>
        </h1>
        {session && (
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const { error } = await client().auth.signOut();
                if (error) throw error;
              })
            }
          >
            Sign out / बाहर निकलें
          </button>
        )}
      </header>
      {!supabase && (
        <aside>
          Configure Supabase URL and anon key in{" "}
          <code>apps/shop/.env.local</code> to use the shop. / दुकान चलाने के लिए
          Supabase सेट करें।
        </aside>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">Working / काम जारी है…</p>}
      {!session ? (
        <section>
          <h2>Sign in / प्रवेश</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const values = data(e.currentTarget);
              void run(async () => {
                const { error } = await client().auth.signInWithPassword({
                  email: values.email,
                  password: values.password,
                });
                if (error) throw error;
              });
            }}
          >
            <Field
              label="Email / ईमेल"
              name="email"
              type="email"
              autoComplete="email"
            />
            <Field
              label="Password / पासवर्ड"
              name="password"
              type="password"
              autoComplete="current-password"
              minLength={6}
            />
            <button disabled={busy || !supabase}>Sign in / प्रवेश करें</button>
            <button
              type="button"
              disabled={busy || !supabase}
              onClick={(e) => {
                const form = e.currentTarget.form;
                if (!form?.reportValidity()) return;
                const values = data(form);
                void run(async () => {
                  const { error } = await client().auth.signUp({
                    email: values.email,
                    password: values.password,
                  });
                  if (error) throw error;
                  window.alert(
                    "Check your email for confirmation / पुष्टि के लिए ईमेल देखें",
                  );
                });
              }}
            >
              Create account / खाता बनाएँ
            </button>
          </form>
        </section>
      ) : (
        <>
          <label>
            Your store / आपकी दुकान
            <select
              value={storeId}
              disabled={busy}
              onChange={(e) => {
                setStoreId(e.target.value);
                setTab("Inventory");
                setError("");
                setMessage("");
              }}
            >
              <option value="">Add a store / दुकान जोड़ें</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          {!storeId ? (
            <Profile
              key={session.user.id}
              run={run}
              busy={busy}
              onSave={saved}
            />
          ) : (
            <StoreWorkspace
              key={`${session.user.id}:${storeId}`}
              store={stores.find((s) => s.id === storeId)!}
              tab={tab}
              setTab={setTab}
              run={run}
              busy={busy}
              saved={saved}
              onError={setError}
            />
          )}
        </>
      )}
      <details>
        <summary>Help / सहायता</summary>
        <ol>
          <li>Add a shop and its hours. / दुकान और समय जोड़ें।</li>
          <li>
            Record purchases by batch or reviewed CSV. All quantities are packs.
            / बैच या CSV से खरीद जोड़ें। मात्रा पैक में है।
          </li>
          <li>
            Scan/search a medicine, check the cart and prescription, then
            complete sale. / दवा खोजें, कार्ट और पर्चा जाँचें, फिर बिक्री करें।
          </li>
          <li>
            Use invoice history to reprint. Never repeat a sale just to print. /
            दोबारा प्रिंट के लिए बिल सूची खोलें, नई बिक्री न करें।
          </li>
          <li>
            Check expired stock daily and record negative adjustments when
            disposing of it. / एक्सपायर स्टॉक जाँचें और हटाने पर ऋणात्मक समायोजन करें।
          </li>
        </ol>
      </details>
    </main>
  );
}

function StoreWorkspace({
  store,
  tab,
  setTab,
  run,
  busy,
  saved,
  onError,
}: {
  store: Store;
  tab: string;
  setTab: (tab: string) => void;
  run: Run;
  busy: boolean;
  saved: (id: string) => Promise<void>;
  onError: (error: string) => void;
}) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [names, setNames] = useState<Record<string, ShopMedicine>>({});
  const [secrets, setSecrets] = useState({ licence_no: "", gstin: "" });
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(
    null,
  );
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [loaded, setLoaded] = useState(false);
  const generation = useRef(0);
  const enabled = process.env.NEXT_PUBLIC_ENABLE_RESERVATIONS === "true";
  const reports = process.env.NEXT_PUBLIC_ENABLE_REPORTS === "true";
  const refresh = useCallback(async () => {
    const version = ++generation.current;
    const [stock, offers, privateRows, profile, holds] = await Promise.all([
      rpc<Batch[]>("shop_inventory", { store_id: store.id }),
      rows<Deal>("deals", store.id),
      rows<{ licence_no: string; gstin: string }>("store_private", store.id),
      rpc<{ lat: number; lng: number }>("store_detail", { store_id: store.id }),
      enabled
        ? rows<Reservation>("reservations", store.id)
        : Promise.resolve([]),
    ]);
    const ids = [
      ...new Set([
        ...stock.map((b) => b.medicine_id),
        ...offers.flatMap((d) => (d.medicine_id ? [d.medicine_id] : [])),
        ...holds.map((r) => r.medicine_id),
      ]),
    ];
    const medicines: ShopMedicine[] = [];
    for (let i = 0; i < ids.length; i += 1000)
      medicines.push(...(await catalog("", ids.slice(i, i + 1000))));
    if (version !== generation.current) return;
    setBatches(stock);
    setDeals(offers);
    setSecrets(privateRows[0] || { licence_no: "", gstin: "" });
    setLocation(profile);
    setReservations(holds);
    setNames(Object.fromEntries(medicines.map((m) => [m.medicine_id, m])));
    setLoaded(true);
  }, [store.id, enabled]);
  useEffect(() => {
    let active = true;
    refresh().catch((e: Error) => {
      if (active) onError(e.message);
    });
    return () => {
      active = false;
      generation.current++;
    };
  }, [refresh, onError]);
  const tabs = [
    ["Inventory", "स्टॉक"],
    ["Quick sell", "बिक्री"],
    ["CSV import", "आयात"],
    ["Prices & deals", "कीमत/ऑफ़र"],
    ["Invoices", "बिल"],
    ["Profile", "दुकान"],
    ...(enabled ? [["Reservations", "आरक्षण"]] : []),
    ...(reports ? [["Reports", "रिपोर्ट"]] : []),
  ];
  const onInvoice = (result: Invoice) => {
    setInvoice(result);
    // A refresh failure must not turn a committed sale into a failed checkout.
    void refresh().catch((e: Error) =>
      onError(`Sale saved; refresh failed / बिक्री सहेजी गई: ${e.message}`),
    );
  };
  return (
    <>
      <nav>
        {tabs.map(([key, label]) => (
          <button
            key={key}
            aria-pressed={tab === key}
            disabled={busy}
            onClick={() => setTab(key)}
          >
            {key} / {label}
          </button>
        ))}
        <button disabled={busy} onClick={() => void run(refresh)}>
          Refresh / ताज़ा करें
        </button>
      </nav>
      {!loaded ? (
        <p>Loading store / दुकान लोड हो रही है…</p>
      ) : (
        <>
          {tab === "Inventory" && (
            <Inventory
              storeId={store.id}
              batches={batches}
              run={run}
              busy={busy}
              refresh={refresh}
            />
          )}
          {/* Keep checkout mounted across tabs so history checks cannot discard a pending request. */}
          <div hidden={tab !== "Quick sell"}>
            <Checkout
              storeId={store.id}
              batches={batches}
              run={run}
              busy={busy}
              onInvoice={onInvoice}
            />
          </div>
          {tab === "CSV import" && (
            <CsvImport
              storeId={store.id}
              batches={batches}
              run={run}
              busy={busy}
              refresh={refresh}
            />
          )}
          {tab === "Prices & deals" && (
            <Deals
              storeId={store.id}
              batches={batches}
              deals={deals}
              names={names}
              run={run}
              busy={busy}
              refresh={refresh}
            />
          )}
          {tab === "Profile" && location && (
            <Profile
              store={store}
              location={location}
              secrets={secrets}
              run={run}
              busy={busy}
              onSave={saved}
            />
          )}
          {(tab === "Invoices" || tab === "Reports") && (
            <History
              storeId={store.id}
              batches={batches}
              reports={tab === "Reports"}
              run={run}
              busy={busy}
              onInvoice={onInvoice}
            />
          )}
          {tab === "Reservations" && enabled && (
            <Pickups
              reservations={reservations}
              names={names}
              run={run}
              busy={busy}
              refresh={refresh}
              onInvoice={onInvoice}
            />
          )}
        </>
      )}
      {invoice && <Receipt invoice={invoice} />}
    </>
  );
}
