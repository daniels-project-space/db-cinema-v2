"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { formatDeliveryPostcode, normalizeDeliveryPostcode } from "../../../shared/deliveryPostcode";

// Keep pasted address text out of the postcode-only suggestion request.
const postcodePrefix = /^(?:[A-Z]{1,2}|[A-Z]{1,2}\d[A-Z\d]?(?: ?\d[A-Z]{0,2})?|GIR(?: ?0A{0,2})?)$/;

type DeliveryPostcodeSelectorProps = {
  value: string;
  onChange: (value: string) => void;
  required: boolean;
};

export function DeliveryPostcodeSelector({ value, onChange, required }: DeliveryPostcodeSelectorProps) {
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [suggestionError, setSuggestionError] = useState(false);
  const [lookupAttempt, setLookupAttempt] = useState(0);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const showSuggestions = suggestionsOpen && suggestions.length > 0;
  const validPostcode = !!normalizeDeliveryPostcode(value);
  const requestId = useRef(0);
  const postcodeInput = useRef<HTMLInputElement>(null);
  const suggestionList = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const list = suggestionList.current;
    const option = list?.children[activeIndex];
    if (!showSuggestions || !list || !option) return;
    const viewport = list.getBoundingClientRect();
    const bounds = option.getBoundingClientRect();
    if (bounds.top < viewport.top) list.scrollTop -= viewport.top - bounds.top;
    else if (bounds.bottom > viewport.bottom) list.scrollTop += bounds.bottom - viewport.bottom;
  }, [activeIndex, showSuggestions, suggestions]);

  useEffect(() => {
    const query = value.trim().toUpperCase();
    const currentRequest = ++requestId.current;
    setSuggestions([]);
    setActiveIndex(-1);
    setLoading(false);
    setSuggestionError(false);
    if (query.length < 2 || !postcodePrefix.test(query) || normalizeDeliveryPostcode(query)) {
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
          const formatted = formatDeliveryPostcode(postcode);
          return formatted ? [formatted] : [];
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
  }, [value, lookupAttempt]);

  function choose(postcode: string) {
    onChange(postcode);
    setSuggestions([]);
    setActiveIndex(-1);
    setSuggestionError(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!suggestions.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSuggestionsOpen(true);
      setActiveIndex((index) => (index + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSuggestionsOpen(true);
      setActiveIndex((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
    } else if (event.key === "Enter" && showSuggestions && activeIndex >= 0) {
      event.preventDefault();
      choose(suggestions[activeIndex]);
    } else if (event.key === "Escape" && showSuggestions) {
      event.preventDefault();
      setSuggestionsOpen(false);
      setActiveIndex(-1);
    }
  }

  return (
    <div className="relative">
      <label htmlFor="co-delivery-postcode" className="mb-2 block text-xs font-medium text-white/75">Delivery postcode{required ? " *" : " (optional)"}</label>
      <input
        ref={postcodeInput}
        id="co-delivery-postcode"
        value={value}
        onChange={(event) => { setSuggestionsOpen(true); onChange(event.target.value); }}
        onFocus={() => setSuggestionsOpen(true)}
        onBlur={() => { setSuggestionsOpen(false); setActiveIndex(-1); }}
        onKeyDown={handleKeyDown}
        autoComplete="shipping postal-code"
        maxLength={12}
        placeholder="Start typing a UK postcode"
        role="combobox"
        aria-required={required}
        aria-autocomplete="list"
        aria-expanded={showSuggestions}
        aria-controls={showSuggestions ? "co-delivery-postcode-options" : undefined}
        aria-activedescendant={showSuggestions && activeIndex >= 0 ? `co-delivery-postcode-option-${activeIndex}` : undefined}
        aria-describedby="co-delivery-postcode-help"
        className="input w-full"
      />
      {showSuggestions && (
        <ul ref={suggestionList} id="co-delivery-postcode-options" role="listbox" aria-label="Matching UK postcodes" className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-white/15 bg-[#151413]/95 p-1 shadow-overlay backdrop-blur-xl">
          {suggestions.map((postcode, index) => (
            <li id={`co-delivery-postcode-option-${index}`} key={postcode} role="option" aria-selected={activeIndex === index}>
              <button type="button" tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(postcode)} className={`min-h-11 w-full rounded-lg px-3 text-left text-sm text-white/90 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200 ${activeIndex === index ? "bg-white/10" : "hover:bg-white/10"}`}>
                {postcode}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p id="co-delivery-postcode-help" aria-live="polite" className="mt-1.5 text-xs leading-relaxed text-white/55 empty:hidden">
        {loading ? "Finding matching postcodes…" : suggestionError ? "Suggestions are unavailable. Enter the full postcode to continue." : !validPostcode && (required ? "Use the postcode for your delivery address." : "Enter a postcode to compare courier prices.")}
      </p>
      {suggestionError && !validPostcode && (
        <button
          type="button"
          onClick={() => {
            postcodeInput.current?.focus({ preventScroll: true });
            setSuggestionsOpen(true);
            setLookupAttempt((attempt) => attempt + 1);
          }}
          className="min-h-11 rounded px-1 text-xs font-medium text-amber-200 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200"
        >
          Retry postcode suggestions
        </button>
      )}
    </div>
  );
}
