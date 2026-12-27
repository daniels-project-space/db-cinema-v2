"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { IconArrowRight } from "@/components/icons";
import { OpenGafferChat } from "@/components/gaffer/OpenGafferChat";

/** Realistic London cinema-rental questions cycled in the hero placeholder. */
export const CONTACT_GAFFER_PROMPTS = [
  "Need an FX3 + 24-70 GM for Friday?",
  "Can I collect from Trafalgar Square at 9am?",
  "What lenses fit my Sony E-mount?",
  "Is an Aputure 600d free this weekend?",
  "Can you deliver a gimbal kit to Shoreditch?",
  "Which mics suit a two-person interview?",
  "Can I extend my rental by a day?",
] as const;

/** Title of the /contact disclosure that holds the traditional team contact form. */
export const CONTACT_TEAM_DISCLOSURE_LABEL = "Need more help? No problem — contact the team";

const MAX_PROMPT_LENGTH = 320;
const TYPE_MS = 45;
const DELETE_MS = 22;
const HOLD_MS = 1800;
const GAP_MS = 350;

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return reduced;
}

/**
 * Types each prompt, holds it, deletes it, then moves on. With reduced motion
 * (or while the renter is typing) it shows one static prompt instead.
 */
export function useTypewriterPlaceholder(prompts: readonly string[], { paused, reducedMotion }: { paused: boolean; reducedMotion: boolean }): string {
  const [text, setText] = useState<string>(prompts[0] ?? "");
  useEffect(() => {
    if (reducedMotion || paused || !prompts.length) {
      setText(prompts[0] ?? "");
      return;
    }
    let index = 0;
    let chars = 0;
    let deleting = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const target = prompts[index];
      chars += deleting ? -1 : 1;
      setText(target.slice(0, chars));
      if (!deleting && chars >= target.length) { deleting = true; timer = setTimeout(tick, HOLD_MS); return; }
      if (deleting && chars <= 0) { deleting = false; index = (index + 1) % prompts.length; timer = setTimeout(tick, GAP_MS); return; }
      timer = setTimeout(tick, deleting ? DELETE_MS : TYPE_MS);
    };
    setText("");
    timer = setTimeout(tick, GAP_MS);
    return () => clearTimeout(timer);
  }, [prompts, paused, reducedMotion]);
  return text;
}

function openGaffer(prompt?: string) {
  window.dispatchEvent(new CustomEvent("dbc:open-gaffer-chat", { detail: { prompt } }));
}

/** Gaffer-first hero for /contact: ask straight away, team contact is secondary. */
export function ContactGafferHero() {
  const inputId = useId();
  const hintId = useId();
  const [question, setQuestion] = useState("");
  const [focused, setFocused] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const placeholder = useTypewriterPlaceholder(CONTACT_GAFFER_PROMPTS, { paused: focused || question.length > 0, reducedMotion });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    openGaffer(text ? text.slice(0, MAX_PROMPT_LENGTH) : undefined);
  }

  return (
    <section aria-labelledby={`${inputId}-title`} data-testid="contact-gaffer-hero" className="spot gradient-border rounded-3xl p-5 sm:p-7">
      <p className="hud-label !text-accent-300">Fastest answer</p>
      <h2 id={`${inputId}-title`} className="mt-2 font-display text-xl font-semibold text-white/95 sm:text-2xl">Ask Gaffer — live stock, quotes and booking help</h2>
      <form onSubmit={submit} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <label htmlFor={inputId} className="sr-only">Ask Gaffer a question</label>
        <input
          id={inputId}
          data-testid="contact-gaffer-input"
          value={question}
          onChange={event => setQuestion(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={placeholder}
          aria-describedby={hintId}
          maxLength={MAX_PROMPT_LENGTH}
          autoComplete="off"
          enterKeyHint="send"
          className="input min-h-12 w-full flex-1 text-base"
        />
        <button type="submit" className="btn-primary group inline-flex min-h-12 items-center justify-center gap-2 px-5">
          Ask Gaffer
          <IconArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
        </button>
      </form>
      <p id={hintId} className="mt-2 text-xs leading-relaxed text-white/45">Gaffer opens with your question ready to send. It checks live stock and prices, and passes you to the team when needed.</p>
      <div className="mt-5"><OpenGafferChat /></div>
    </section>
  );
}
