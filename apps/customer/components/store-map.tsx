// Owner: Rohan (P2 / Leaflet map and synchronized store selection)
"use client";
import { useEffect, useRef, useState } from "react";
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Popup,
  useMap,
} from "react-leaflet";
import type { Store } from "@sasta/contracts";
import "leaflet/dist/leaflet.css";
import { copy } from "../lib/features";
function MapViewport({
  stores,
  selected,
}: {
  stores: Store[];
  selected: string | null;
}) {
  const map = useMap();
  const active = stores.find((store) => store.store_id === selected);
  const locations = stores.map(({ lat, lng }) => `${lat},${lng}`).join(";");
  const activeLocation = active ? `${active.lat},${active.lng}` : null;
  useEffect(() => {
    function coordinates(location: string): [number, number] {
      const [lat, lng] = location.split(",").map(Number);
      return [lat, lng];
    }
    if (activeLocation) {
      map.panTo(coordinates(activeLocation));
    } else {
      map.fitBounds(locations.split(";").map(coordinates), {
        padding: [24, 24],
        maxZoom: 14,
      });
    }
  }, [map, locations, activeLocation]);
  return null;
}

export default function StoreMap({
  stores,
  selected,
  onSelect,
  lang,
  compact = false,
}: {
  stores: Store[];
  selected: string | null;
  onSelect: (id: string) => void;
  lang: keyof typeof copy;
  compact?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [tileError, setTileError] = useState(false);
  const t = copy[lang];
  const hasStores = stores.length > 0;
  useEffect(() => {
    const target = container.current;
    if (!target || visible) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setVisible(true);
      },
      { rootMargin: "120px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasStores, visible]);

  if (!hasStores) return <p>{t.mapEmpty}</p>;
  return (
    <div ref={container} role="region" aria-label={t.mapLabel}>
      {visible ? (
        <MapContainer
          center={[stores[0].lat, stores[0].lng]}
          zoom={13}
          scrollWheelZoom={false}
          style={{ height: compact ? 220 : 320, borderRadius: 16 }}
        >
          <MapViewport stores={stores} selected={selected} />
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            eventHandlers={{ tileerror: () => setTileError(true) }}
          />
          {stores.map((store) => (
            <CircleMarker
              key={store.store_id}
              center={[store.lat, store.lng]}
              radius={selected === store.store_id ? 14 : 9}
              pathOptions={{
                color: selected === store.store_id ? "#b85c00" : "#146c43",
              }}
              eventHandlers={{ click: () => onSelect(store.store_id) }}
            >
              <Popup>{store.store_name}</Popup>
            </CircleMarker>
          ))}
        </MapContainer>
      ) : (
        <p className={compact ? "map-placeholder compact" : "map-placeholder"}>
          {t.mapLoading}
        </p>
      )}
      {tileError && <p role="status">{t.mapFailed}</p>}
    </div>
  );
}
