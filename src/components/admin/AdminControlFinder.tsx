"use client";
import { useEffect, useId, useRef, useState } from "react";
import { type AccountControl, findInteractiveAccountControls } from "./accountControlSearch";
import styles from "./AccountAdmin.module.css";

type FinderProps = {contextKey:string; notice:string; onSelect:(control:AccountControl)=>void; rentalSelected?:boolean; initialQuery?:string};

export function AccountControlSearch({contextKey, ...props}: FinderProps) {
  return <ScopedAccountControlSearch key={contextKey} {...props} />;
}

function ScopedAccountControlSearch({notice, onSelect, rentalSelected = true, initialQuery = ""}: Omit<FinderProps, "contextKey">) {
  const [query, setQuery] = useState(initialQuery);
  const [open, setOpen] = useState(Boolean(initialQuery));
  const [activeIndex, setActiveIndex] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const matches = findInteractiveAccountControls(query);
  const results = (rentalSelected ? matches : matches.filter(control => !control.rental)).slice(0, 8);
  const selected = results[Math.min(activeIndex, results.length - 1)];
  useEffect(() => {
    const list = listRef.current;
    const option = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!list || !option) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
  }, [open, selected?.id]);
  function choose(control: AccountControl) { onSelect(control); setQuery(""); setActiveIndex(0); setOpen(false); }
  return <div className={styles.controlSearch} onBlur={event => {if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);}}>
    <label className={styles.controlSearchInput}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>
      <span className={styles.srOnly}>Find an admin control</span>
      <input data-testid="admin-control-search" type="search" role="combobox" maxLength={100} placeholder={rentalSelected ? "Find a rental or account control…" : "Find an account control…"} value={query} onChange={event => {setQuery(event.target.value); setActiveIndex(0); setOpen(true);}} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); return; }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          if (!open) { setOpen(true); setActiveIndex(0); }
          else if (results.length) setActiveIndex(current => (current + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
        } else if (event.key === "Enter" && open && selected) { event.preventDefault(); choose(selected); }
      }} aria-expanded={open} aria-controls={open ? listId : undefined} aria-autocomplete="list" aria-activedescendant={open && selected ? `${listId}-${selected.id}` : undefined} autoComplete="off" />
    </label>
    {open && <div ref={listRef} id={listId} role="listbox" className={styles.controlResults} aria-label="Matching admin controls">
      {results.map((control, index) => <button type="button" role="option" tabIndex={-1} aria-selected={selected?.id === control.id} id={`${listId}-${control.id}`} key={control.id} data-testid={`admin-control-${control.id}`} onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActiveIndex(index)} onClick={() => choose(control)}><span><strong>{control.label}</strong><small>{control.description}</small></span><span aria-hidden="true">↗</span></button>)}
      {!results.length && <p>{!rentalSelected && matches.some(control => control.rental) ? "Select a rental chat to find rental controls." : "No matching controls. Try another word."}</p>}
    </div>}
    {notice && <p role="status" className={styles.controlNotice}>{notice}</p>}
  </div>;
}
