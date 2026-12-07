"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { normalizeDeliveryPostcode } from "../../../shared/deliveryPostcode";

type DeliveryPostcodeSelectorProps = {
  value: string;
  onChange: (value: string) => void;
  required: boolean;
};

export function DeliveryPostcodeSelector({ value, onChange, required }: DeliveryPostcodeSelectorProps) {
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [suggestionError, setSuggestionError] = useState(false);
  const [selectedPostcode, setSelectedPostcode] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const selected = !!selectedPostcode && normalizeDeliveryPostcode(value) === normalizeDeliveryPostcode(selectedPostcode);
  const requestId = useRef(0);

  useEffect(() => {
    const query = value.trim();
    const currentRequest = ++requestId.current;
    setSuggestions([]);
    setActiveIndex(-1);
    setLoading(false);
    setSuggestionError(false);
    if (query.length < 2 || normalizeDeliveryPostcode(query)) {
      return;
    }

    const controller = new AbortController();
    let responseTimer: number | undefined;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setSuggestionError(false);
      responseTimer = window.setTimeout(() => {
        controller.abort();
        if (requestId.current === currentRequest) {
          setSuggestionError(true);
          setLoading(false);
        }
      }, 4_000);
      try {
        const response = await fetch(`https://api.postcodes.io/postcodes?q=${encodeURIComponent(query)}&limit=6`, { signal: controller.signal });
        if (!response.ok) throw new Error("Postcode suggestions are unavailable");
        const body: unknown = await response.json();
        const results = typeof body === "object" && body !== null && "result" in body && Array.isArray(body.result) ? body.result : [];
        const postcodes = [...new Set(results.flatMap((result) => {
          const postcode = typeof result === "object" && result !== null && "postcode" in result && typeof result.postcode === "string" ? result.postcode : "";
          return normalizeDeliveryPostcode(postcode) ? [postcode] : [];
        }))];
        if (!controller.signal.aborted && requestId.current === currentRequest) {
          setSuggestions(postcodes);
          setActiveIndex(-1);
        }
      } catch {
        if (!controller.signal.aborted && requestId.current === currentRequest) {
          setSuggestions([]);
          setSuggestionError(true);
        }
      } finally {
        window.clearTimeout(responseTimer);
        if (!controller.signal.aborted && requestId.current === currentRequest) setLoading(false);
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(responseTimer);
      controller.abort();
    };
  }, [value]);

  function choose(postcode: string) {
    setSelectedPostcode(postcode);
    onChange(postcode);
    setSuggestions([]);
    setActiveIndex(-1);
    setSuggestionError(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!suggestions.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
    } else if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      choose(suggestions[activeIndex]);
    } else if (event.key === "Escape") {
      setSuggestions([]);
      setActiveIndex(-1);
    }
  }

  return (
    <div className="relative">
      <label htmlFor="co-delivery-postcode" className="mb-2 block text-xs font-medium text-white/75">Delivery postcode{required ? " *" : " (optional)"}</label>
      <input
        id="co-delivery-postcode"
        value={value}
        onChange={(event) => { setSelectedPostcode(""); onChange(event.target.value); }}
        onKeyDown={handleKeyDown}
        autoComplete="shipping postal-code"
        maxLength={12}
        placeholder="Start typing a UK postcode"
        role="combobox"
        aria-required={required}
        aria-autocomplete="list"
        aria-expanded={suggestions.length > 0}
        aria-controls="co-delivery-postcode-options"
        aria-activedescendant={activeIndex >= 0 ? `co-delivery-postcode-option-${activeIndex}` : undefined}
        aria-describedby="co-delivery-postcode-help"
        className="input w-full"
      />
      {suggestions.length > 0 && (
        <ul id="co-delivery-postcode-options" role="listbox" aria-label="Matching UK postcodes" className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-white/15 bg-[#151413]/95 p-1 shadow-2xl backdrop-blur-xl">
          {suggestions.map((postcode, index) => (
            <li id={`co-delivery-postcode-option-${index}`} key={postcode} role="option" aria-selected={activeIndex === index}>
              <button type="button" tabIndex={-1} onClick={() => choose(postcode)} className={`min-h-11 w-full rounded-lg px-3 text-left text-sm text-white/90 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200 ${activeIndex === index ? "bg-white/10" : "hover:bg-white/10"}`}>
                {postcode}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p id="co-delivery-postcode-help" aria-live="polite" className="mt-1.5 text-xs leading-relaxed text-white/55">
        {loading ? "Finding matching postcodes…" : suggestionError ? "Suggestions are unavailable. Enter the full postcode to continue." : selected && required ? "Enter the full delivery address below." : required ? "Use the postcode for your delivery address." : "Enter a postcode to compare courier prices."}
      </p>
    </div>
  );
}
