// Owner: Vinayak (P4 / profile, hours and map onboarding)
"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { LUCKNOW } from "@sasta/contracts";
import type { Hours, Run, Store } from "../lib/types";
import { rpc } from "../lib/client";
import { data, Field } from "./common";
const PinMap = dynamic(() => import("./pin-map"), { ssr: false });
const days = [
  "Monday / सोमवार",
  "Tuesday / मंगलवार",
  "Wednesday / बुधवार",
  "Thursday / गुरुवार",
  "Friday / शुक्रवार",
  "Saturday / शनिवार",
  "Sunday / रविवार",
];
export function Profile({
  store,
  location,
  secrets,
  run,
  busy,
  onSave,
}: {
  store?: Store;
  location?: { lat: number; lng: number };
  secrets?: { licence_no: string; gstin: string };
  run: Run;
  busy: boolean;
  onSave: (id: string) => Promise<void>;
}) {
  const [pin, setPin] = useState(
    location || { lat: LUCKNOW.lat, lng: LUCKNOW.lng },
  );
  const [hours, setHours] = useState<Hours>(
    store?.hours?.weekly?.length === 7
      ? store.hours
      : {
          weekly: days.map(() => ({
            closed: false,
            from: "09:00",
            to: "21:00",
          })),
        },
  );
  return (
    <section>
      <h2>{store ? "Edit shop / दुकान बदलें" : "Add shop / दुकान जोड़ें"}</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = data(e.currentTarget);
          void run(async () => {
            const id = await rpc<string>("save_shop_profile", {
              ...values,
              store_id: store?.id || null,
              ...pin,
              hours,
            });
            await onSave(id);
          });
        }}
      >
        <fieldset disabled={busy}>
          <Field
            label="Store name / दुकान का नाम"
            name="name"
            defaultValue={store?.name}
          />
          <Field
            label="Address / पता"
            name="address"
            defaultValue={store?.address}
          />
          <Field
            label="Pincode / पिनकोड"
            name="pincode"
            pattern="[0-9]{6}"
            defaultValue={store?.pincode}
          />
          <Field
            label="Phone / फ़ोन"
            name="phone"
            type="tel"
            defaultValue={store?.phone}
          />
          <Field
            label="Pharmacist / फार्मासिस्ट"
            name="pharmacist_name"
            defaultValue={store?.pharmacist_name}
          />
          <Field
            label="Licence (private) / लाइसेंस (निजी)"
            name="licence_no"
            defaultValue={secrets?.licence_no}
          />
          <Field
            label="GSTIN (optional) / GSTIN (वैकल्पिक)"
            name="gstin"
            required={false}
            defaultValue={secrets?.gstin}
          />
        </fieldset>
        <fieldset disabled={busy}>
          <legend>Location / स्थान</legend>
          <p>
            Click to place the pin, use GPS or enter coordinates. / नक्शे पर क्लिक
            करें, GPS चुनें या निर्देशांक दर्ज करें।
          </p>
          <PinMap {...pin} onChange={(lat, lng) => setPin({ lat, lng })} />
          <Field
            label="Latitude / अक्षांश"
            type="number"
            min={-90}
            max={90}
            step="any"
            value={pin.lat}
            onChange={(e) =>
              setPin({
                ...pin,
                lat: Math.max(-90, Math.min(90, Number(e.target.value) || 0)),
              })
            }
          />
          <Field
            label="Longitude / देशांतर"
            type="number"
            min={-180}
            max={180}
            step="any"
            value={pin.lng}
            onChange={(e) =>
              setPin({
                ...pin,
                lng: Math.max(-180, Math.min(180, Number(e.target.value) || 0)),
              })
            }
          />
          <button
            type="button"
            onClick={() =>
              void run(
                () =>
                  new Promise<void>((resolve, reject) => {
                    if (!navigator.geolocation) {
                      reject(new Error("GPS unavailable / GPS उपलब्ध नहीं"));
                      return;
                    }
                    navigator.geolocation.getCurrentPosition(
                      (p) => {
                        setPin({
                          lat: p.coords.latitude,
                          lng: p.coords.longitude,
                        });
                        resolve();
                      },
                      () =>
                        reject(
                          new Error(
                            "GPS denied; enter coordinates / निर्देशांक दर्ज करें",
                          ),
                        ),
                      { timeout: 10000 },
                    );
                  }),
              )
            }
          >
            Use GPS / GPS से चुनें
          </button>
        </fieldset>
        <fieldset disabled={busy}>
          <legend>Weekly hours (IST) / साप्ताहिक समय</legend>
          <p>Same-day opening intervals / एक ही दिन के खुलने-बंद होने का समय</p>
          {hours.weekly.map((day, i) => (
            <div className="hours" key={days[i]}>
              <label>
                <input
                  type="checkbox"
                  checked={day.closed}
                  onChange={(e) =>
                    setHours({
                      weekly: hours.weekly.map((d, n) =>
                        n === i ? { ...d, closed: e.target.checked } : d,
                      ),
                    })
                  }
                />
                {days[i]} — Closed / बंद
              </label>
              {!day.closed && (
                <>
                  <Field
                    label="Open / खुलना"
                    type="time"
                    value={day.from}
                    onChange={(e) =>
                      setHours({
                        weekly: hours.weekly.map((d, n) =>
                          n === i ? { ...d, from: e.target.value } : d,
                        ),
                      })
                    }
                  />
                  <Field
                    label="Close / बंद होना"
                    type="time"
                    value={day.to}
                    onChange={(e) =>
                      setHours({
                        weekly: hours.weekly.map((d, n) =>
                          n === i ? { ...d, to: e.target.value } : d,
                        ),
                      })
                    }
                  />
                </>
              )}
            </div>
          ))}
        </fieldset>
        <button disabled={busy}>Save shop / सहेजें</button>
      </form>
    </section>
  );
}
