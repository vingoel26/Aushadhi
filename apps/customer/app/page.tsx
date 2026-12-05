// Owner: Rohan (P2 / customer home, review, basket and results journeys)
"use client";
import dynamic from "next/dynamic";
import { useEffect, useState, useRef } from "react";
import {
  LUCKNOW,
  type Medicine,
  type Price,
  type Store,
  type Scan,
  type ApiComponents,
  type Plan,
  type Match,
} from "@sasta/contracts";
import {
  search,
  prices,
  nearby,
  categories,
  rpc,
  api,
  supabase,
  demo,
  ageLabel,
} from "../lib/client";
import { features, copy } from "../lib/features";
import { Button } from "../components/button";

const StoreMap = dynamic(() => import("../components/store-map"), {
  ssr: false,
});
type ScanStock = ApiComponents["schemas"]["ScanStock"];
type ReviewScan = Omit<ScanStock, "items"> & {
  items: (Omit<Scan["items"][number], "parsed"> &
    Pick<ScanStock["items"][number], "parsed"> &
    Partial<Pick<ScanStock["items"][number], "offers" | "candidate_offers">>)[];
};
type Deal = { id: string; store_id: string; discount_pct: number };
type StoreProfile = { hours: Record<string, unknown> };
const areas = [
  ["26.8467,80.9462", "Hazratganj · 226001"],
  ["26.86,80.98", "Gomti Nagar · 226010"],
  ["26.88,80.94", "Aliganj · 226024"],
];
type ActionRegion = "medicine" | "scan" | "basket";
type Basket = { medicine: Medicine; qty: number }[];
type Alternative = {
  medicine_id: string;
  brand: string;
  min_price: number | null;
};

export default function Home() {
  const [lang, setLang] = useState<"en" | "hi">("en");
  const [location, setLocation] = useState(LUCKNOW);
  const [query, setQuery] = useState("");
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [selected, setSelected] = useState<Medicine | null>(null);
  const [offers, setOffers] = useState<Price[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [alternatives, setAlternatives] = useState<Alternative[]>([]);
  const [basket, setBasket] = useState<Basket>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [activePlan, setActivePlan] = useState(0);
  const [activeStore, setActiveStore] = useState<string | null>(null);
  const [scan, setScan] = useState<ReviewScan | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [manual, setManual] = useState("");
  const [error, setError] = useState("");
  const [pendingAction, setPendingAction] = useState<ActionRegion | null>(null);
  const [actionError, setActionError] = useState<{
    region: ActionRegion;
    message: string;
  } | null>(null);
  const actionLock = useRef(false);
  const busy = pendingAction !== null;
  const [info, setInfo] = useState<
    | { kind: "generic"; data: ApiComponents["schemas"]["Explainer"] }
    | { kind: "otc"; data: ApiComponents["schemas"]["Info"] }
    | null
  >(null);
  const [large, setLarge] = useState(false);
  const [contrast, setContrast] = useState(false);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [category, setCategory] = useState("");
  const [categoryList, setCategoryList] = useState<string[]>([]);
  const [searchError, setSearchError] = useState("");
  const [searching, setSearching] = useState(true);
  const [loadedSearch, setLoadedSearch] = useState("");
  const [retry, setRetry] = useState(0);
  const [availabilityRevision, setAvailabilityRevision] = useState(0);
  const [status, setStatus] = useState("");
  const [stripResult, setStripResult] = useState<Match["candidates"] | null>(
    null,
  );
  const [profile, setProfile] = useState<StoreProfile | null>(null);
  const [profileError, setProfileError] = useState("");
  const tripVersion = useRef(0);
  const detailVersion = useRef(0);
  const areaPicker = useRef<HTMLSelectElement>(null);
  const detailsHeading = useRef<HTMLHeadingElement>(null);
  const detailsTrigger = useRef<HTMLButtonElement | null>(null);
  const [saved, setSaved] = useState<Plan[]>([]);
  const [showSaved, setShowSaved] = useState(false);
  const [refill, setRefill] = useState("");
  const [rxFilter, setRxFilter] = useState("all");
  const [priceLimit, setPriceLimit] = useState("");
  const [sortBy, setSortBy] = useState("price");
  const t = copy[lang];
  const searchKey = JSON.stringify([query.trim(), category, location, retry]);
  const loadingSearch = searching && loadedSearch !== searchKey;

  async function action(region: ActionRegion, work: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setActionError(null);
    setPendingAction(region);
    try {
      await work();
    } catch (error) {
      setActionError({
        region,
        message: error instanceof Error ? error.message : t.unknownError,
      });
    } finally {
      actionLock.current = false;
      setPendingAction(null);
    }
  }
  function actionFeedback(region: ActionRegion) {
    return (
      <>
        {pendingAction === region && <p role="status">{t.working}</p>}
        {actionError?.region === region && (
          <p role="alert" className="error">
            {actionError.message}
          </p>
        )}
      </>
    );
  }
  useEffect(() => {
    let current = true;
    categories()
      .then((values) => {
        if (current) setCategoryList(values);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);
  useEffect(() => {
    let generation = 0;
    let current = true;
    async function refresh() {
      const request = ++generation;
      try {
        const [meds, shops, localDeals, selectedOffers] = await Promise.all([
          search(query.trim() || category, location),
          nearby(location),
          demo ? Promise.resolve([]) : rpc<Deal[]>("deals_near", location),
          selected
            ? prices(selected.medicine_id, location)
            : Promise.resolve([]),
        ]);
        if (!current || generation !== request) return;
        setMedicines(meds);
        setLoadedSearch(searchKey);
        setStores(shops);
        setDeals(localDeals);
        setOffers(selectedOffers);
        setSearchError("");
      } catch (error) {
        if (current && generation === request)
          setSearchError(error instanceof Error ? error.message : t.loadError);
      } finally {
        if (current && generation === request) setSearching(false);
      }
    }
    setSearching(true);
    const debounce = setTimeout(() => void refresh(), 200);
    return () => {
      current = false;
      clearTimeout(debounce);
    };
  }, [
    query,
    category,
    location,
    selected,
    retry,
    availabilityRevision,
    searchKey,
    t,
  ]);
  useEffect(() => {
    if (demo || !supabase) return;
    const client = supabase;
    const refresh = () => setAvailabilityRevision((revision) => revision + 1);
    const channel = client
      .channel("availability")
      .on("broadcast", { event: "stock_changed" }, refresh)
      .on("broadcast", { event: "deals_changed" }, refresh)
      .subscribe();
    const poll = setInterval(refresh, 30_000);
    return () => {
      clearInterval(poll);
      void client.removeChannel(channel);
    };
  }, []);
  useEffect(() => {
    setAlternatives([]);
    if (!selected) return;
    let current = true;
    const pending = demo
      ? search("", location).then((catalog) =>
          catalog.filter(
            (m) =>
              m.salt_key === selected.salt_key &&
              m.form === selected.form &&
              m.medicine_id !== selected.medicine_id,
          ),
        )
      : rpc<Alternative[]>("generic_alternatives", {
          medicine_id: selected.medicine_id,
          ...location,
        });
    pending
      .then((items) => {
        if (current) setAlternatives(items);
      })
      .catch(() => {
        if (current) setError(t.alternativesError);
      });
    return () => {
      current = false;
    };
  }, [selected, location, t]);
  useEffect(() => {
    setProfile(null);
    setProfileError("");
    if (!activeStore || demo) return;
    let current = true;
    rpc<StoreProfile | null>("store_detail", { store_id: activeStore })
      .then((data) => {
        if (current) setProfile(data);
      })
      .catch(() => {
        if (current) setProfileError(t.profileError);
      });
    return () => {
      current = false;
    };
  }, [activeStore, t]);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => {
    try {
      if (localStorage.getItem("sasta.language") === "hi") setLang("hi");
      const stored = localStorage.getItem("sasta.location");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (
          Number.isFinite(parsed.lat) &&
          Number.isFinite(parsed.lng) &&
          Math.abs(parsed.lat) <= 90 &&
          Math.abs(parsed.lng) <= 180
        )
          setLocation({
            ...LUCKNOW,
            lat: parsed.lat,
            lng: parsed.lng,
            radius_km: [2, 5, 10, 25].includes(parsed.radius_km)
              ? parsed.radius_km
              : LUCKNOW.radius_km,
          });
      }
      if (features.offline) {
        const storedPlans: unknown = JSON.parse(
          localStorage.getItem("sasta.plans") || "[]",
        );
        if (Array.isArray(storedPlans))
          setSaved(
            storedPlans.filter(
              (plan): plan is Plan =>
                plan != null &&
                ["cheapest", "nearest", "balanced", "partial"].includes(
                  plan.plan_id,
                ) &&
                Number.isFinite(plan.total) &&
                Number.isFinite(plan.total_distance_km),
            ),
          );
      }
      if (features.tracker)
        setRefill(localStorage.getItem("sasta.refill") || "");
    } catch {
      setError(copy.en.settingsError);
    }
  }, []);
  function invalidateTrip() {
    tripVersion.current++;
    setPlans([]);
    setActivePlan(0);
    setActiveStore(null);
  }
  function changeLocation(next: typeof LUCKNOW) {
    invalidateTrip();
    setLocation(next);
    setOffers([]);
    setStores([]);
    setDeals([]);
    setScan(
      (previous) =>
        previous && {
          ...previous,
          items: previous.items.map((item) => ({
            ...item,
            offers: [],
            candidate_offers: [],
          })),
        },
    );
    setError("");
    try {
      localStorage.setItem("sasta.location", JSON.stringify(next));
    } catch {
      setStatus(t.locationSet);
    }
  }
  function addMedicines(medicines: Medicine[]) {
    setBasket((old) => {
      const next = new Map(
        old.map((item) => [item.medicine.medicine_id, item]),
      );
      for (const medicine of medicines) {
        const existing = next.get(medicine.medicine_id);
        next.set(medicine.medicine_id, {
          medicine,
          qty: Math.min(1000, (existing?.qty ?? 0) + 1),
        });
      }
      return [...next.values()];
    });
    invalidateTrip();
  }
  function show(medicine: Medicine) {
    detailVersion.current++;
    setSelected(medicine);
    setOffers([]);
    setInfo(null);
  }
  useEffect(() => {
    if (selected) detailsHeading.current?.focus();
  }, [selected]);

  async function uploadPrescription(file: File) {
    const body = new FormData();
    body.append("image", file);
    const params = new URLSearchParams({
      lat: String(location.lat),
      lng: String(location.lng),
      radius_km: String(location.radius_km),
    });
    const result = await api<ApiComponents["schemas"]["ScanStock"]>(
      `/v1/scan/prescription/stock?${params}`,
      body,
    );
    setScan(result);
    setReviewed(false);
    setToken(result.rx_token);
  }
  async function reviewTexts(texts: string[]) {
    if (texts.length > 50 || texts.some((text) => !text || text.length > 300))
      throw new Error(t.limitNames);
    const matches = await api<Match[]>("/v1/match", { texts });
    setToken(null);
    setReviewed(false);
    setScan({
      scan_id: "manual",
      items: matches.map((match, index) => ({
        raw_text: texts[index],
        parsed: { name: texts[index], strength: null, form: null },
        match,
        needs_review: true,
      })),
      warnings: [t.manualWarning],
      rx_token: null,
    });
  }
  const duplicate = basket.some((a, index) =>
    basket.some(
      (b, other) =>
        index !== other && a.medicine.salt_key === b.medicine.salt_key,
    ),
  );
  const currentPlan = plans[activePlan];
  const mappedStores = currentPlan
    ? stores.filter((s) =>
        currentPlan.stores.some((p) => p.store_id === s.store_id),
      )
    : offers.length
      ? offers
      : stores;
  const visibleMedicines = medicines.filter(
    (medicine) =>
      (!category || medicine.category === category) &&
      (rxFilter === "all" || medicine.rx_required === (rxFilter === "rx")) &&
      (!priceLimit ||
        (medicine.min_price != null &&
          medicine.min_price <= Number(priceLimit))),
  );
  const browsing = !query.trim() && !category;
  const displayedMedicines = browsing
    ? [...visibleMedicines]
        .sort((a, b) => b.stores_count - a.stores_count)
        .slice(0, 12)
    : visibleMedicines;
  const orderedOffers = [...offers].sort((a, b) =>
    sortBy === "price" ? a.price - b.price : a.distance_km - b.distance_km,
  );
  const area = `${location.lat},${location.lng}`;
  const selectedStore = mappedStores.find(
    (store) => store.store_id === activeStore,
  );
  return (
    <main className={`${large ? "large" : ""} ${contrast ? "contrast" : ""}`}>
      <a className="skip-link" href="#compare">
        {t.skip}
      </a>
      <header>
        <a href="/" className="logo">
          Sasta Dawa<span>{t.city}</span>
        </a>
        <p>{t.tagline}</p>
        {(process.env.NEXT_PUBLIC_SHOP_URL || demo) && (
          <a
            href={
              process.env.NEXT_PUBLIC_SHOP_URL || "http://localhost:3001/shop"
            }
          >
            {t.shop}
          </a>
        )}
      </header>
      {demo && <aside className="notice">{t.demoNotice}</aside>}
      <section className="hero">
        <h1>{t.heading}</h1>
        <p>{t.intro}</p>
        <a className="button secondary" href="#scan">
          {t.scan}
        </a>
        <div className="location-controls">
          <Button
            type="button"
            onClick={() => {
              const unavailable = () => {
                setError(t.locationError);
                areaPicker.current?.focus();
              };
              if (!navigator.geolocation) {
                unavailable();
                return;
              }
              navigator.geolocation.getCurrentPosition(
                ({ coords }) =>
                  changeLocation({
                    ...location,
                    lat: coords.latitude,
                    lng: coords.longitude,
                  }),
                unavailable,
                { timeout: 10000 },
              );
            }}
          >
            {t.useLocation}
          </Button>
          <label>
            {t.area}
            <select
              ref={areaPicker}
              value={areas.some(([value]) => value === area) ? area : "gps"}
              onChange={(event) => {
                const [lat, lng] = event.target.value.split(",").map(Number);
                changeLocation({ ...location, lat, lng });
              }}
            >
              <option value="gps" disabled>
                {t.currentLocation}
              </option>
              {areas.map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>
      <div className="search-dock">
        <label>
          {t.search}
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t.searchHint}
            type="search"
          />
        </label>
        <a href="#basket">
          {t.basket} ({basket.length})
        </a>
      </div>
      {features.accessibility && (
        <nav className="row" aria-label={t.accessibility}>
          <Button
            onClick={() => {
              const next = lang === "en" ? "hi" : "en";
              setLang(next);
              try {
                localStorage.setItem("sasta.language", next);
              } catch {
                setStatus(copy[next].languageForVisit);
              }
            }}
          >
            English / हिन्दी
          </Button>
          <Button aria-pressed={large} onClick={() => setLarge(!large)}>
            {t.largeText}
          </Button>
          <Button
            aria-pressed={contrast}
            onClick={() => setContrast(!contrast)}
          >
            {t.contrast}
          </Button>
        </nav>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {status && <p role="status">{status}</p>}
      <nav className="rail" aria-label={t.categories}>
        {["", ...categoryList].map((value) => (
          <Button
            key={value}
            aria-pressed={category === value}
            onClick={() => setCategory(value)}
          >
            {value === "Pain relief"
              ? t.painRelief
              : value === "Prescription"
                ? t.prescriptionCategory
                : value || t.allCategories}
          </Button>
        ))}
      </nav>
      <section aria-labelledby="local-deals-title">
        <h2 id="local-deals-title">{t.localDeals}</h2>
        {deals.length ? (
          <ul
            className="deals-carousel"
            tabIndex={0}
            aria-labelledby="local-deals-title"
          >
            {deals.map((deal) => (
              <li key={deal.id}>
                <strong>
                  {stores.find((store) => store.store_id === deal.store_id)
                    ?.store_name ?? t.localDeals}
                </strong>
                <span>
                  {t.discount} {deal.discount_pct}%
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p>{t.noDeals}</p>
        )}
      </section>
      <section id="compare" tabIndex={-1} aria-busy={loadingSearch}>
        <h2>{query || category ? t.compare : t.browse}</h2>
        {searchError && (
          <p role="alert" className="error">
            {searchError}{" "}
            <Button onClick={() => setRetry(retry + 1)}>{t.retry}</Button>
          </p>
        )}
        {loadingSearch && <p role="status">{t.loading}</p>}
        <div className="row">
          <label>
            {t.rxFilter}
            <select
              value={rxFilter}
              onChange={(e) => setRxFilter(e.target.value)}
            >
              <option value="all">{t.allMedicines}</option>
              <option value="otc">{t.otcOnly}</option>
              <option value="rx">{t.rxOnly}</option>
            </select>
          </label>
          <label>
            {t.maxPrice}
            <input
              type="number"
              min="0"
              value={priceLimit}
              onChange={(e) => setPriceLimit(e.target.value)}
            />
          </label>
          <label>
            {t.distance}
            <select
              value={location.radius_km}
              onChange={(event) =>
                changeLocation({
                  ...location,
                  radius_km: Number(event.target.value),
                })
              }
            >
              {[2, 5, 10, 25].map((radius) => (
                <option key={radius} value={radius}>
                  {radius} km
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.storeOrder}
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              <option value="price">{t.cheapest}</option>
              <option value="distance">{t.nearest}</option>
            </select>
          </label>
        </div>
        {browsing &&
          !loadingSearch &&
          !searchError &&
          displayedMedicines.length > 0 && <p>{t.browseRanking}</p>}
        <div className="grid">
          {!loadingSearch &&
            !searchError &&
            displayedMedicines.map((medicine) => (
              <article key={medicine.medicine_id}>
                <span className="pill">
                  {medicine.rx_required ? t.rxBadge : t.otcBadge}
                </span>
                <h3>
                  <button
                    className="text-button"
                    aria-expanded={
                      selected?.medicine_id === medicine.medicine_id
                    }
                    onClick={(event) => {
                      detailsTrigger.current = event.currentTarget;
                      if (selected?.medicine_id === medicine.medicine_id) {
                        detailsHeading.current?.focus();
                      } else {
                        show(medicine);
                      }
                    }}
                  >
                    {medicine.brand}
                  </button>
                </h3>
                <p>
                  {medicine.strength} · {medicine.form} · {medicine.pack_size}
                </p>
                <p className="price">
                  {medicine.min_price == null
                    ? t.noStock
                    : lang === "hi"
                      ? `₹${medicine.min_price} ${t.from}`
                      : `${t.from} ₹${medicine.min_price}`}
                </p>
                <Button onClick={() => addMedicines([medicine])}>
                  {t.add}
                </Button>
              </article>
            ))}
        </div>
        {!loadingSearch && !searchError && !visibleMedicines.length && (
          <p>{t.noMatches}</p>
        )}
      </section>
      {selected && (
        <section
          id="medicine-detail"
          className="panel"
          aria-labelledby="medicine-title"
        >
          <h2 id="medicine-title" ref={detailsHeading} tabIndex={-1}>
            {selected.brand}
          </h2>
          <Button
            onClick={() => {
              detailVersion.current++;
              setSelected(null);
              setOffers([]);
              setAlternatives([]);
              detailsTrigger.current?.focus();
            }}
          >
            {t.closeDetails}
          </Button>
          {actionFeedback("medicine")}
          <p>{t.availabilityDisclaimer}</p>
          <p>
            {selected.generic_name} · {selected.strength} · {selected.form} ·{" "}
            {selected.pack_size}
          </p>
          <p>{selected.rx_required ? t.rxRequired : t.otc}</p>
          {!offers.length && !searching && <p>{t.noOffers}</p>}
          {orderedOffers.map((offer) => (
            <article key={offer.store_id}>
              <h3>
                {offer.store_name} · ₹{offer.price}
              </h3>
              <p>
                {offer.availability === "low" ? t.low : t.stock} ·{" "}
                {offer.distance_km.toFixed(1)} km ·{" "}
                {ageLabel(offer.updated_at, undefined, lang)}
              </p>
              {!!offer.deals.length && (
                <p>
                  {t.discounts}:{" "}
                  {offer.deals
                    .map((deal) => `${deal.discount_pct}%`)
                    .join(", ")}
                </p>
              )}
              <p>
                {t.callConfirm}{" "}
                {Date.now() - Date.parse(offer.updated_at) > 3_600_000
                  ? t.stale
                  : ""}
              </p>
            </article>
          ))}
          {orderedOffers.length > 0 && (
            <details className="map-details">
              <summary>{t.offerMap}</summary>
              <StoreMap
                stores={orderedOffers}
                selected={activeStore}
                onSelect={setActiveStore}
                lang={lang}
                compact
              />
            </details>
          )}
          <h3>{t.alternatives}</h3>
          {alternatives.map((m) => (
            <p key={m.medicine_id}>
              {m.brand} ·{" "}
              {m.min_price === null ? t.unavailable : `₹${m.min_price}`} ·{" "}
              {t.checkSwitch}
            </p>
          ))}
          {!alternatives.length && <p>{t.noAlternatives}</p>}
          <Button
            onClick={() =>
              action("medicine", async () => {
                const request = detailVersion.current;
                const data = await api<ApiComponents["schemas"]["Explainer"]>(
                  `/v1/medicines/${selected.medicine_id}/generic-explainer`,
                );
                if (request === detailVersion.current)
                  setInfo({ kind: "generic", data });
              })
            }
          >
            {t.genericInfo}
          </Button>{" "}
          {!selected.rx_required && (
            <Button
              onClick={() =>
                action("medicine", async () => {
                  const request = detailVersion.current;
                  const data = await api<ApiComponents["schemas"]["Info"]>(
                    `/v1/medicines/${selected.medicine_id}/info`,
                  );
                  if (request === detailVersion.current)
                    setInfo({ kind: "otc", data });
                })
              }
            >
              {t.otcInfo}
            </Button>
          )}
          {info && (
            <div aria-live="polite">
              {lang === "hi" && <p>{t.apiLanguage}</p>}
              {info.kind === "generic" ? (
                <div lang="en">
                  <p>{info.data.why_same.join(" ")}</p>
                  <p>{info.data.ask_your_pharmacist.join(" ")}</p>
                </div>
              ) : (
                <>
                  <h3>{t.uses}</h3>
                  <p lang="en">{info.data.uses.join(" ")}</p>
                  <h3>{t.sideEffects}</h3>
                  <p lang="en">{info.data.side_effects.join(" ")}</p>
                  <h3>{t.precautions}</h3>
                  <p lang="en">{info.data.precautions.join(" ")}</p>
                  <p lang="en">{info.data.disclaimer}</p>
                  <p>
                    {t.source}: {info.data.source} · {info.data.generated_at}
                  </p>
                </>
              )}
            </div>
          )}
        </section>
      )}
      <section id="scan" className="panel">
        <h2>{t.scan}</h2>
        {actionFeedback("scan")}
        <p>{t.imageDisclosure}</p>
        <label className="row">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          {t.consent}
        </label>
        <label>
          {t.image}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            capture="environment"
            disabled={!consent || busy}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (!file) return;
              setScan(null);
              setToken(null);
              void action("scan", () => uploadPrescription(file));
            }}
          />
        </label>
        {features.strip && (
          <>
            <label>
              {t.strip}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={!consent || busy}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (!file) return;
                  setStripResult(null);
                  void action("scan", async () => {
                    const body = new FormData();
                    body.append("image", file);
                    const result = await api<ApiComponents["schemas"]["Strip"]>(
                      "/v1/scan/strip",
                      body,
                    );
                    setStripResult(result.candidates);
                  });
                }}
              />
            </label>
            {stripResult && (
              <div aria-live="polite">
                <h3>{t.stripResults}</h3>
                {stripResult.length ? (
                  <ul>
                    {stripResult.map((candidate, index) => (
                      <li key={`${candidate.medicine_id}-${index}`}>
                        {candidate.brand} · {Math.round(candidate.score * 100)}%
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{t.noStrip}</p>
                )}
              </div>
            )}
          </>
        )}
        <label>
          {t.manual}
          <textarea
            value={manual}
            onChange={(e) => setManual(e.target.value)}
          />
        </label>
        <Button
          disabled={!manual.trim() || busy}
          onClick={() =>
            action("scan", () =>
              reviewTexts(
                manual
                  .split("\n")
                  .map((line) => line.trim())
                  .filter(Boolean),
              ),
            )
          }
        >
          {t.matchNames}
        </Button>
        {scan && (
          <fieldset disabled={busy}>
            <legend className="sr-only">{t.reviewGroup}</legend>
            <h3>{t.review}</h3>
            {scan.warnings.map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
            {scan.items.map((item, index) => (
              <article key={index}>
                <h4>
                  {t.medicine} {index + 1}
                </h4>
                <p>
                  {[item.parsed.name, item.parsed.strength, item.parsed.form]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {item.needs_review && <p>{t.needsReview}</p>}
                <input
                  aria-label={`${t.correct} ${index + 1}`}
                  value={item.raw_text}
                  onChange={(e) => {
                    const items = [...scan.items];
                    items[index] = {
                      ...item,
                      raw_text: e.target.value,
                      match: {
                        medicine_id: null,
                        candidates: [],
                        confidence: 0,
                      },
                      needs_review: true,
                      offers: [],
                      candidate_offers: [],
                    };
                    setScan({ ...scan, items });
                    setReviewed(false);
                    setToken(null);
                  }}
                />
                <Button
                  onClick={() =>
                    action("scan", async () => {
                      const [match] = await api<Match[]>("/v1/match", {
                        texts: [item.raw_text],
                      });
                      const items = [...scan.items];
                      items[index] = {
                        ...item,
                        match,
                        needs_review: match.medicine_id === null,
                      };
                      setScan({ ...scan, items });
                      setReviewed(false);
                    })
                  }
                >
                  {t.rematch}
                </Button>
                <label>
                  {t.catalogMatch} {index + 1}
                  <select
                    value={item.match.medicine_id || ""}
                    onChange={(e) => {
                      const items = [...scan.items];
                      items[index] = {
                        ...item,
                        offers: [],
                        candidate_offers: [],
                        match: {
                          ...item.match,
                          medicine_id: e.target.value || null,
                        },
                      };
                      setScan({ ...scan, items });
                      setReviewed(false);
                      setToken(null);
                    }}
                  >
                    <option value="">{t.unmatched}</option>
                    {item.match.candidates.map((candidate) => (
                      <option
                        key={candidate.medicine_id}
                        value={candidate.medicine_id}
                      >
                        {candidate.brand} · {Math.round(candidate.score * 100)}%
                      </option>
                    ))}
                  </select>
                </label>
                {item.offers?.length || item.candidate_offers?.length ? (
                  <p>
                    {item.offers?.length ? t.nearbyOffers : t.candidateOffers}:{" "}
                    {(item.offers?.length ? item.offers : item.candidate_offers)
                      ?.map(
                        (offer) =>
                          `₹${offer.price} · ${offer.distance_km.toFixed(1)} km`,
                      )
                      .join(" / ")}
                  </p>
                ) : null}
                <Button
                  onClick={() => {
                    setScan({
                      ...scan,
                      items: scan.items.filter((_, i) => i !== index),
                    });
                    setReviewed(false);
                  }}
                >
                  {t.removeItem}
                </Button>
              </article>
            ))}
            <label className="row">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(e) => setReviewed(e.target.checked)}
              />
              {t.checked}
            </label>
            <Button
              disabled={
                !reviewed ||
                !scan.items.length ||
                scan.items.some((i) => !i.match.medicine_id)
              }
              onClick={() =>
                action("scan", async () => {
                  const reviewedMedicines = await Promise.all(
                    scan.items.map(async (item) => {
                      const candidate = item.match.candidates.find(
                        (match) => match.medicine_id === item.match.medicine_id,
                      );
                      const catalog = await search(
                        candidate?.brand ?? item.raw_text,
                        location,
                      );
                      const medicine = catalog.find(
                        (row) => row.medicine_id === item.match.medicine_id,
                      );
                      if (!medicine) throw new Error(t.reviewLookupError);
                      return medicine;
                    }),
                  );
                  addMedicines(reviewedMedicines);
                  setStatus(t.reviewAdded);
                  setScan(null);
                })
              }
            >
              {t.confirm}
            </Button>
          </fieldset>
        )}
      </section>
      <section id="basket" className="panel">
        <h2>{t.basket}</h2>
        {actionFeedback("basket")}
        {basket.map((item) => (
          <div className="row" key={item.medicine.medicine_id}>
            <span>{item.medicine.brand}</span>
            <label>
              {t.qty}
              <input
                type="number"
                min="1"
                max="1000"
                value={item.qty}
                onChange={(e) => {
                  const qty = Math.max(
                    1,
                    Math.min(1000, Math.trunc(Number(e.target.value))),
                  );
                  setBasket(
                    basket.map((b) => (b === item ? { ...b, qty } : b)),
                  );
                  invalidateTrip();
                }}
              />
            </label>
            <Button
              onClick={() => {
                setBasket(basket.filter((b) => b !== item));
                invalidateTrip();
              }}
            >
              {t.remove}
            </Button>
            {item.medicine.rx_required && <span>{t.rxBasket}</span>}
          </div>
        ))}
        {!basket.length && <p>{t.emptyBasket}</p>}
        {duplicate && <p role="alert">{t.duplicates}</p>}
        <Button
          disabled={!basket.length || busy}
          onClick={() =>
            action("basket", async () => {
              if (basket.length > 50) throw new Error(t.basketLimit);
              const version = ++tripVersion.current;
              const result = await api<{ plans: Plan[] }>(
                "/v1/basket/optimize",
                {
                  items: basket.map((b) => ({
                    medicine_id: b.medicine.medicine_id,
                    qty: b.qty,
                  })),
                  ...location,
                },
              );
              if (version !== tripVersion.current) return;
              setPlans(result.plans);
              setActivePlan(0);
              setActiveStore(null);
              setStatus(result.plans.length ? t.plansReady : t.noPlans);
            })
          }
        >
          {t.findPlans}
        </Button>
        {features.reservations && (
          <Button
            disabled={!currentPlan || !!scan || busy}
            onClick={() =>
              action("basket", async () => {
                if (basket.length !== 1 || !currentPlan?.stores.length)
                  throw new Error(t.reserveSingle);
                const item = basket[0];
                if (item.medicine.rx_required && !token)
                  throw new Error(t.reserveRx);
                if (
                  !currentPlan.stores[0].items.some(
                    (entry) => entry.medicine_id === item.medicine.medicine_id,
                  )
                )
                  throw new Error(t.reserveMissing);
                const contact = window.prompt(t.pickupPhone);
                if (!contact) return;
                await api("/v1/reservations", {
                  store_id: currentPlan.stores[0].store_id,
                  medicine_id: item.medicine.medicine_id,
                  qty: item.qty,
                  contact,
                  rx_token: token,
                });
                setStatus(t.reserveSuccess);
              })
            }
          >
            {t.reserve}
          </Button>
        )}
      </section>
      <section>
        <h2>{t.options}</h2>
        {plans.length > 0 && (
          <nav className="rail" aria-label={t.plans}>
            {plans.map((plan, index) => (
              <Button
                key={plan.plan_id}
                aria-pressed={index === activePlan}
                onClick={() => {
                  setActivePlan(index);
                  setActiveStore(null);
                }}
              >
                {t[plan.plan_id]} · ₹{plan.total}
              </Button>
            ))}
          </nav>
        )}
        {currentPlan && (
          <p>
            ₹{currentPlan.total} · {currentPlan.total_distance_km} km (
            {t.straightLine}) · {t.savings} ₹{currentPlan.savings_vs_mrp} ·{" "}
            {currentPlan.missing.length
              ? `${t.missing}: ${currentPlan.missing.map((id) => basket.find((item) => item.medicine.medicine_id === id)?.medicine.brand ?? t.medicine).join(", ")}. `
              : t.allCovered}
            {t.indicative}
          </p>
        )}
        <StoreMap
          stores={mappedStores}
          selected={activeStore}
          onSelect={setActiveStore}
          lang={lang}
        />
        <div className="grid">
          {mappedStores.map((store) => (
            <article
              key={store.store_id}
              className={activeStore === store.store_id ? "selected" : ""}
            >
              <h3>
                <button
                  className="text-button"
                  aria-pressed={activeStore === store.store_id}
                  onClick={() => setActiveStore(store.store_id)}
                >
                  {store.store_name}
                </button>
              </h3>
              <p>
                {store.address} · {store.distance_km.toFixed(1)} km
              </p>
              <p>
                {store.badges.join(" · ")} {store.source === "demo" && "DEMO"}
              </p>
              <p>
                {store.pharmacist_name
                  ? `${t.pharmacist}: ${store.pharmacist_name}`
                  : t.noPharmacist}{" "}
                · {store.verified ? t.verified : t.unverified}
              </p>
              {store.is_open !== null && (
                <p>{store.is_open ? t.open : t.closed}</p>
              )}
              {currentPlan?.stores
                .find((entry) => entry.store_id === store.store_id)
                ?.items.map((item) => (
                  <p key={item.medicine_id}>
                    {basket.find(
                      (entry) =>
                        entry.medicine.medicine_id === item.medicine_id,
                    )?.medicine.brand ?? t.medicine}{" "}
                    · {item.qty} × ₹{item.price}
                  </p>
                ))}
              {!!deals.filter((deal) => deal.store_id === store.store_id)
                .length && (
                <p>
                  {t.discounts}:{" "}
                  {deals
                    .filter((deal) => deal.store_id === store.store_id)
                    .map((deal) => `${deal.discount_pct}%`)
                    .join(", ")}
                </p>
              )}
              {store.phone && <a href={`tel:${store.phone}`}>{t.call}</a>}{" "}
              <a
                href={`https://www.openstreetmap.org/directions?to=${store.lat},${store.lng}`}
                target="_blank"
                rel="noreferrer"
              >
                {t.directions}
              </a>
            </article>
          ))}
        </div>
        {selectedStore && (
          <aside className="panel" aria-label={t.storeDetails}>
            <h3>{selectedStore.store_name}</h3>
            <p>{selectedStore.address}</p>
            {typeof profile?.hours?.text === "string" && (
              <p>{profile.hours.text}</p>
            )}
            {profileError && <p>{profileError}</p>}
            {selectedStore.phone && (
              <a href={`tel:${selectedStore.phone}`}>{t.callPharmacy}</a>
            )}
          </aside>
        )}
        {features.sharing && currentPlan && (
          <a
            href={`https://wa.me/?text=${encodeURIComponent(`Sasta Dawa plan: ₹${currentPlan.total}, ${currentPlan.total_distance_km} km. Call stores to confirm. ${demo ? "DEMO DATA" : ""}`)}`}
          >
            {t.share}
          </a>
        )}
        {features.offline && (
          <div>
            <Button
              disabled={!plans.length}
              onClick={() => {
                localStorage.setItem("sasta.plans", JSON.stringify(plans));
                setSaved(plans);
              }}
            >
              {t.saveResults}
            </Button>
            <Button
              disabled={!saved.length}
              onClick={() => {
                setShowSaved(true);
              }}
            >
              {t.loadResults}
            </Button>
            <Button
              onClick={() => {
                localStorage.removeItem("sasta.plans");
                setSaved([]);
                setShowSaved(false);
              }}
            >
              {t.deleteResults}
            </Button>
            {showSaved && saved.length > 0 && (
              <section className="panel" aria-label={t.savedResults}>
                <h3>{t.savedResults}</h3>
                <p role="status">{t.savedStale}</p>
                <ul>
                  {saved.map((plan) => (
                    <li key={plan.plan_id}>
                      {t[plan.plan_id]} · ₹{plan.total} ·{" "}
                      {plan.total_distance_km} km
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
        {features.tracker && (
          <label>
            {t.refill}
            <input
              type="date"
              value={refill}
              onChange={(e) => {
                setRefill(e.target.value);
                localStorage.setItem("sasta.refill", e.target.value);
              }}
            />
            {currentPlan && (
              <span>
                {t.savings}: ₹{currentPlan.savings_vs_mrp}
              </span>
            )}
          </label>
        )}
      </section>
      <footer>
        {t.availabilityDisclaimer}
        <br />
        {t.noCommerce}
      </footer>
    </main>
  );
}
