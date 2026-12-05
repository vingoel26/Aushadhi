// Owner: Vinayak (P4 / shop location picker)
"use client";
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  useMapEvents,
  useMap,
} from "react-leaflet";
import { useEffect } from "react";
import "leaflet/dist/leaflet.css";
function Pin({
  lat,
  lng,
  onChange,
}: {
  lat: number;
  lng: number;
  onChange: (lat: number, lng: number) => void;
}) {
  const map = useMap();
  useMapEvents({
    click: (event) => onChange(event.latlng.lat, event.latlng.lng),
  });
  useEffect(() => {
    map.panTo([lat, lng]);
  }, [map, lat, lng]);
  return <CircleMarker center={[lat, lng]} radius={10} />;
}
export default function PinMap(props: {
  lat: number;
  lng: number;
  onChange: (lat: number, lng: number) => void;
}) {
  return (
    <MapContainer
      center={[props.lat, props.lng]}
      zoom={15}
      style={{ height: 300 }}
      scrollWheelZoom={false}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Pin {...props} />
    </MapContainer>
  );
}
