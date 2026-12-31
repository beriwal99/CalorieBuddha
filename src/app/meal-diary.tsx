"use client";

import Image from "next/image";
import { useSyncExternalStore, useState, useEffect, useRef } from "react";
import { combineDiary } from "@/lib/nutrition";
import { estimationMemories, memoryName, type MemoryVersion } from "@/lib/memory";
import { useLocalText } from "./use-local-text";
import NutritionPanel from "./nutrition-panel";
import { useAccount } from "./account";
import ChangePassword from "./change-password";
import VoiceDictation from "./voice-dictation";
import { insertVoiceTranscript, type VoiceAnchor } from "@/lib/voice-diary";
import { useCloudDiary } from "./use-cloud-diary";
import { useMemories } from "./use-memories";
import { useScreenRefresh } from "./use-screen-refresh";
import { useTargets } from "./use-targets";
import TargetsPanel from "./targets-panel";
import TrendsPanel from "./trends-panel";
import MemoryPanel from "./memory-panel";
import { importBrowserData } from "./import-browser-data";

const storagePrefix = "caloriebuddha:note:";

function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateFromKey(key: string) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

function adjacentDate(key: string, offset: number) {
  const date = dateFromKey(key);
  date.setDate(date.getDate() + offset);
  return dateKey(date);
}

function subscribeToDay(callback: () => void) {
  const interval = window.setInterval(callback, 30_000);
  window.addEventListener("focus", callback);
  return () => {
    window.clearInterval(interval);
    window.removeEventListener("focus", callback);
  };
}

function Arrow({ direction }: { direction: "left" | "right" }) {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" className={direction === "right" ? "arrow-right" : undefined}>
      <path d="m14 6-6 6 6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CalendarPicker({ date, today, label, onSelect }: { date: string; today: string; label: string; onSelect: (date: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [month, setMonth] = useState("");
  const selected = dateFromKey(date);
  const first = month ? dateFromKey(month) : new Date(selected.getFullYear(), selected.getMonth(), 1, 12);
  const year = first.getFullYear();
  const monthIndex = first.getMonth();
  const dayCount = new Date(year, monthIndex + 1, 0).getDate();
  const monthTitle = first.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  function moveMonth(offset: number) {
    setMonth(dateKey(new Date(year, monthIndex + offset, 1, 12)));
  }

  function select(value: string) {
    onSelect(value);
    dialog.current?.close();
  }

  return <>
    <button className="date-picker-trigger" type="button" aria-haspopup="dialog" aria-label={`Choose diary date, ${label}, ${selected.toLocaleDateString()}`} onClick={() => {
      setMonth(dateKey(new Date(selected.getFullYear(), selected.getMonth(), 1, 12)));
      dialog.current?.showModal();
    }}>
      <span className="date-day">{label}</span>
      <span className="date-subline">{selected.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}<span className="date-chevron" aria-hidden="true" /></span>
    </button>
    <dialog ref={dialog} className="calendar-dialog" aria-label="Choose diary date" onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      <div className="calendar-content">
        <div className="calendar-heading"><h2>Choose date</h2><button type="button" className="calendar-close" aria-label="Close calendar" onClick={() => dialog.current?.close()}>×</button></div>
        <div className="calendar-month">
          <button type="button" className="nav-button" aria-label="Previous month" onClick={() => moveMonth(-1)}><Arrow direction="left" /></button>
          <strong aria-live="polite">{monthTitle}</strong>
          <button type="button" className="nav-button" aria-label="Next month" disabled={dateKey(first).slice(0, 7) >= today.slice(0, 7)} onClick={() => moveMonth(1)}><Arrow direction="right" /></button>
        </div>
        <div className="calendar-grid">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <span key={day} className="calendar-weekday">{day}</span>)}
          {Array.from({ length: first.getDay() }, (_, index) => <span key={`blank-${index}`} />)}
          {Array.from({ length: dayCount }, (_, index) => {
            const day = new Date(year, monthIndex, index + 1, 12);
            const value = dateKey(day);
            return <button key={value} type="button" className={`calendar-day${value === date ? " selected" : ""}${value === today ? " current-day" : ""}`} aria-label={day.toLocaleDateString(undefined, { dateStyle: "full" })} aria-pressed={value === date} aria-current={value === today ? "date" : undefined} disabled={value > today} onClick={() => select(value)}>{index + 1}</button>;
          })}
        </div>
        <button type="button" className="secondary-button calendar-today" onClick={() => select(today)}>Go to today</button>
      </div>
    </dialog>
  </>;
}

export default function MealDiary() {
  const account = useAccount();
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [screen, setScreen] = useState<"diary" | "memories" | "trends">("diary");
  const refresh = useScreenRefresh(screen);
  const memories = useMemories(refresh.memories);
  const targets = useTargets(refresh.diary + refresh.memories + refresh.trends);
  const today = useSyncExternalStore(subscribeToDay, () => dateKey(new Date()), () => "");
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const [recentSave, setRecentSave] = useState<{ date: string; time: number } | null>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const noteCursor = useRef<{ date: string; value: string; offset: number } | null>(null);
  const activeDate = chosenDate && chosenDate < today ? chosenDate : today;
  const legacyNote = useLocalText(activeDate ? storagePrefix + activeDate : null);
  const legacyPlan = useLocalText(activeDate ? `caloriebuddha:planned:${activeDate}` : null);
  // The original keys remain readable. The first edit stores the combined diary independently.
  const localDiary = useLocalText(activeDate ? `caloriebuddha:diary:${activeDate}` : null, combineDiary(legacyNote.value, legacyPlan.value));
  const cloudDiary = useCloudDiary(activeDate, refresh.diary);
  const diary = account ? cloudDiary : localDiary;
  const saveFailed = diary.failed;
  const diaryReady = Boolean(activeDate && (!account || cloudDiary.ready));
  const isToday = activeDate === today;
  const isYesterday = activeDate && activeDate === adjacentDate(today, -1);

  useEffect(() => {
    if (!recentSave) return;
    const timer = window.setTimeout(() => setRecentSave(null), 1600);
    return () => window.clearTimeout(timer);
  }, [recentSave]);

  function saveDiary(value: string) {
    const saved = diary.save(value);
    if (saved) setRecentSave({ date: activeDate, time: Date.now() });
    return saved;
  }

  function appendDiary(text: string) {
    if (!diaryReady) return false;
    const separator = diary.value && !diary.value.endsWith("\n") ? "\n" : "";
    saveDiary(`${diary.value}${separator}${text}`);
    return true;
  }

  function addMeal(memory: MemoryVersion, status: "eaten" | "planned") {
    if (!diaryReady) return;
    const introduction = status === "eaten" ? "Had" : "Planning to have";
    appendDiary(`${introduction} ${memory.name.trim() ? memoryName(memory) : memory.content.trim()}`);
    openScreen("diary");
  }

  function openScreen(next: "diary" | "memories" | "trends") {
    setScreen(next);
    window.scrollTo({ top: 0 });
  }

  async function importLocal() {
    if (!account || importing) return;
    setImporting(true); setImportMessage("");
    try {
      const result = await importBrowserData(account.client, account.session.user.id);
      await memories.reload();
      refresh.refreshAfterImport();
      setImportMessage(`Imported ${result.imported} diary dates, saved items and estimate history. ${result.conflicts ? `${result.conflicts} existing dates were kept in your account. ` : ""}${result.memoryConflicts ? `${result.memoryConflicts} conflicting saved items were kept in your account. ` : ""}Original browser data remains available.`);
    } catch { setImportMessage("Import could not finish. Your browser data is retained; you can retry."); }
    finally { setImporting(false); }
  }

  function focusDiary() {
    const field = noteField.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
    field.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  function rememberCursor(field: HTMLTextAreaElement) {
    noteCursor.current = { date: activeDate, value: field.value, offset: field.selectionEnd };
  }

  function captureVoiceAnchor(): VoiceAnchor {
    const note = noteField.current?.value ?? diary.value;
    const cursor = noteCursor.current;
    return { note, offset: cursor?.date === activeDate && cursor.value === note ? cursor.offset : null };
  }

  function addVoiceText(transcript: string, anchor: VoiceAnchor) {
    const field = noteField.current;
    if (!field || field.dataset.diaryDate !== activeDate) return false;
    const inserted = insertVoiceTranscript(field.value, transcript, anchor);
    if (!saveDiary(inserted.note)) return false;
    noteCursor.current = { date: activeDate, value: inserted.note, offset: inserted.caret };
    window.requestAnimationFrame(() => {
      if (noteField.current === field && field.value === inserted.note) field.setSelectionRange(inserted.caret, inserted.caret);
    });
    return true;
  }

  const noteEditor = (
      <>
        <div className="note-heading">
          <label id="note-label" htmlFor="meal-note">Your food diary</label>
          <span className={`save-status${saveFailed ? " save-warning" : ""}`} role="status">
            {!diaryReady ? "Loading…" : account && cloudDiary.syncing ? "Syncing…" : saveFailed ? account ? "Not synced" : "Not saved" : <><span aria-hidden="true" className="status-dot" /> {recentSave?.date === activeDate ? "Saved just now" : "Saved"}</>}
          </span>
        </div>
        <textarea
          id="meal-note"
          ref={noteField}
          data-diary-date={activeDate}
          value={diary.value}
          onChange={(event) => { rememberCursor(event.currentTarget); saveDiary(event.currentTarget.value); }}
          onSelect={(event) => rememberCursor(event.currentTarget)}
          disabled={!diaryReady}
          placeholder="What did you eat or plan to eat today?"
          spellCheck={true}
        />
        {activeDate && saveFailed && <p className="save-error" role="alert">{account ? "Cloud sync needs attention. Your draft is kept on this device when storage is available." : "Browser storage is unavailable or full. Your changes may be lost if you reload."}</p>}
        {account && cloudDiary.conflict && <div className="clarification-card"><p>A different version was saved on another device. Choose which note to keep.</p><p className="memory-content">Cloud: {cloudDiary.conflict.value || "(empty)"}</p><div className="shake-actions"><button className="secondary-button" type="button" onClick={() => cloudDiary.resolveConflict(true)}>Keep my draft</button><button className="secondary-button" type="button" onClick={() => cloudDiary.resolveConflict(false)}>Use cloud note</button></div></div>}
        {account && saveFailed && !cloudDiary.conflict && <button type="button" className="secondary-button" onClick={() => cloudDiary.ready ? cloudDiary.retry() : window.location.reload()}>Retry sync</button>}
      </>
  );

  return (
    <main className="diary">
      <header className="header">
        <div className="brand">
          <Image className="brand-mark" src="/monk.webp" alt="" width={40} height={40} unoptimized />
          <span>Calorie<span className="brand-accent">Buddha</span></span>
        </div>
        {screen === "diary" ? <nav className="header-actions" aria-label="Diary screens"><button className="screen-button" type="button" onClick={() => openScreen("trends")}>Trends</button><button className="screen-button" type="button" onClick={() => openScreen("memories")}>Saved</button></nav> : <button className="screen-button" type="button" onClick={() => openScreen("diary")}><Arrow direction="left" /> Diary</button>}
      </header>

      <div className="diary-view" hidden={screen !== "diary"}>
        <nav className="date-nav" aria-label="Diary date navigation">
          <div className="date-nav-left"><button type="button" className="nav-button" aria-label="Previous day" disabled={!activeDate} onClick={() => setChosenDate(adjacentDate(activeDate, -1))}><Arrow direction="left" /></button></div>
          {activeDate ? <CalendarPicker date={activeDate} today={today} label={isToday ? "Today" : isYesterday ? "Yesterday" : "Diary date"} onSelect={(value) => setChosenDate(value === today ? null : value)} /> : <span className="date-loading">Loading…</span>}
          <div className="date-nav-right">
            {!isToday && activeDate && <button type="button" className="today-shortcut" onClick={() => setChosenDate(null)}>Today</button>}
            <button type="button" className="nav-button" aria-label="Next day" disabled={!activeDate || isToday} onClick={() => setChosenDate(adjacentDate(activeDate, 1))}><Arrow direction="right" /></button>
          </div>
        </nav>

        {activeDate ? (
          <NutritionPanel
            refresh={refresh.diary}
            key={activeDate}
            date={activeDate}
            input={{
              note: diary.value,
              shake: "",
              labels: "",
              references: account ? undefined : estimationMemories(diary.value, memories.versions),
            }}
            onClarify={focusDiary}
            onAddCorrection={appendDiary}
            memories={memories}
            ready={diaryReady && memories.ready}
            targets={targets.targets?.enabled ? targets.targets : undefined}
            voice={account && screen === "diary" && (
              <VoiceDictation ready={diaryReady} captureAnchor={captureVoiceAnchor} onTranscript={addVoiceText} />
            )}
          >
            {noteEditor}
          </NutritionPanel>
        ) : <section className="note-card" aria-labelledby="note-label">{noteEditor}</section>}
      </div>

      <div className="memory-screen" hidden={screen !== "memories"}>
        <MemoryPanel store={memories} addMeal={addMeal} diaryReady={diaryReady} />
        {account && <TargetsPanel store={targets} />}
        {account && <section className="reference-card">
          <details><summary>Account and browser data</summary><p className="section-hint">{account.session.user.email}</p><p className="section-hint">Import your previous browser diary, saved items and estimates. Existing account dates will be kept.</p><button type="button" className="secondary-button" disabled={importing} onClick={importLocal}>{importing ? "Importing…" : "Import browser data"}</button>{importMessage && <p className="section-hint" role="status">{importMessage}</p>}</details>
          {screen === "memories" && <ChangePassword />}
          <button type="button" className="secondary-button logout-button" onClick={() => account.client.auth.signOut()}>Log out</button>
        </section>}
      </div>
      {screen === "trends" && today && <TrendsPanel refresh={refresh.trends} today={today} onSelect={(date) => { setChosenDate(date); openScreen("diary"); }} targets={targets.targets?.enabled ? targets.targets : undefined} />}
      <p className="storage-caption">{account ? "Private account · synced across devices" : "Stored on this browser"}</p>
    </main>
  );
}
