"use client";

import { LocateFixed } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from "react";

import { LOCATION_DECIMALS } from "@/server/modules/directory/domain/geo";

type Labels = {
  useLocation: string;
  locating: string;
  denied: string;
  unavailable: string;
  privacy: string;
};

type Status = "idle" | "locating" | "denied" | "unavailable";

const noop = () => () => {};
const supported = () => "geolocation" in navigator;

const BUTTON =
  "inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border-2 border-border-strong bg-surface px-5 py-2 text-start font-semibold wrap-anywhere text-ink hover:bg-surface-muted active:border-ink active:bg-surface-muted motion-safe:active:scale-[0.98] aria-disabled:opacity-70 [&_svg]:size-5 [&_svg]:shrink-0";

/** Rounded here, so the precise position never leaves the browser. */
const rounded = (degrees: number) => degrees.toFixed(LOCATION_DECIMALS);

/**
 * Tidies a directory search form submission: a typed pin code supersedes any
 * active location, and blank optional text/type fields are omitted so URLs
 * stay clean.
 */
export function tidySearchFormData(formData: FormData): void {
  const pin = formData.get("pin");
  if (typeof pin === "string" && pin.trim()) {
    formData.delete("lat");
    formData.delete("lng");
  }
  for (const name of ["q", "type"]) {
    const value = formData.get(name);
    if (typeof value === "string" && value.trim() === "") {
      formData.delete(name);
    }
  }
}

/** Query string for a coarsened location search carrying active form filters. */
export function locationSearchParams(
  coords: { latitude: number; longitude: number },
  fields: FormData
): URLSearchParams {
  const query = new URLSearchParams({
    lat: rounded(coords.latitude),
    lng: rounded(coords.longitude),
  });
  for (const name of ["q", "type", "service", "radius"]) {
    const value = fields.get(name);
    if (typeof value === "string" && value.trim() !== "") {
      query.set(name, value.trim());
    }
  }
  return query;
}

/**
 * "Use my location" on the directory search: asks the browser for
 * the visitor's position, rounds it to about a kilometre, and searches from
 * it with the form's service and distance. Hidden where the browser has no
 * geolocation; the pin code works everywhere.
 */
export function UseMyLocation({
  path,
  labels,
}: {
  path: string;
  labels: Labels;
}) {
  const ok = useSyncExternalStore(noop, supported, () => false);
  const [status, setStatus] = useState<Status>("idle");
  const buttonRef = useRef<HTMLButtonElement>(null);
  const request = useRef(0);
  const router = useRouter();

  useEffect(() => {
    if (!ok) return;
    const form = buttonRef.current?.form;
    const cancel = () => {
      request.current++;
      setStatus("idle");
    };
    // Editing the PIN is a newer choice than a pending location request.
    // Do not clear the previously selected location: the visitor may erase
    // that edit and continue refining the existing search.
    const pinEdited = (event: Event) => {
      if (
        event.target instanceof HTMLInputElement &&
        event.target.name === "pin"
      ) {
        cancel();
      }
    };
    const tidyFormData = (event: FormDataEvent) => {
      tidySearchFormData(event.formData);
    };
    form?.addEventListener("formdata", tidyFormData);
    form?.addEventListener("submit", cancel);
    form?.addEventListener("input", pinEdited);
    form?.addEventListener("change", pinEdited);
    window.addEventListener("pagehide", cancel);
    return () => {
      form?.removeEventListener("formdata", tidyFormData);
      form?.removeEventListener("submit", cancel);
      form?.removeEventListener("input", pinEdited);
      form?.removeEventListener("change", pinEdited);
      window.removeEventListener("pagehide", cancel);
      // getCurrentPosition has no abort signal. Ignore any reply after the
      // page was hidden, including when Next keeps the page in an Activity.
      cancel();
    };
  }, [ok]);

  if (!ok) return null;

  function locate(event: MouseEvent<HTMLButtonElement>) {
    if (status === "locating") return;
    const form = event.currentTarget.form;
    const id = ++request.current;
    setStatus("locating");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (id !== request.current) return;
        // Service and distance can change while the permission prompt is
        // open. Use the form's latest values, not the ones at the tap.
        const fields = form ? new FormData(form) : new FormData();
        const query = locationSearchParams(coords, fields);
        setStatus("idle");
        router.push(`${path}?${query.toString()}`);
      },
      (error) => {
        if (id !== request.current) return;
        setStatus(
          error.code === error.PERMISSION_DENIED ? "denied" : "unavailable"
        );
      },
      { enableHighAccuracy: false, maximumAge: 600_000, timeout: 15_000 }
    );
  }

  const message =
    status === "locating"
      ? labels.locating
      : status === "denied"
        ? labels.denied
        : status === "unavailable"
          ? labels.unavailable
          : "";

  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <button
        ref={buttonRef}
        type="button"
        onClick={locate}
        aria-disabled={status === "locating"}
        aria-describedby="use-my-location-privacy"
        className={BUTTON}
      >
        <LocateFixed aria-hidden="true" />
        {labels.useLocation}
      </button>
      <p id="use-my-location-privacy" className="text-sm text-ink-muted">
        {labels.privacy}
      </p>
      <output className="block font-semibold text-ink empty:hidden">
        {message}
      </output>
    </div>
  );
}
