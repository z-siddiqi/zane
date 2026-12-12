<script lang="ts">
  import { nextRun } from "../../../shared/schedules";
  import { schedules, whenLabel, WEEKDAYS, type Repeat, type ScheduleView, type Weekday } from "../schedules";

  interface Props {
    open: boolean;
    /** The agent's folder. */
    path: string;
    /** The schedule to edit; null adds one. */
    schedule: ScheduleView | null;
    onClose: () => void;
  }

  const { open, path, schedule, onClose }: Props = $props();

  const KINDS = [
    { type: "hourly", name: "Hourly" },
    { type: "daily", name: "Daily" },
    { type: "weekdays", name: "Weekdays" },
    { type: "weekly", name: "Weekly" },
  ] as const;
  const DAY_LETTERS: Record<Weekday, string> = { MO: "M", TU: "T", WE: "W", TH: "T", FR: "F", SA: "S", SU: "S" };
  const DAY_NAMES: Record<Weekday, string> = { MO: "Monday", TU: "Tuesday", WE: "Wednesday", TH: "Thursday", FR: "Friday", SA: "Saturday", SU: "Sunday" };

  let name = $state("");
  let prompt = $state("");
  let kind = $state<Repeat["type"]>("daily");
  let time = $state("09:00");
  let hours = $state(4);
  let days = $state<Weekday[]>(["MO"]);
  let busy = $state(false);
  let error = $state<string | null>(null);

  const repeat = $derived<Repeat>(
    kind === "hourly" ? { type: "hourly", intervalHours: hours }
    : kind === "weekly" ? { type: "weekly", days, time }
    : { type: kind, time },
  );
  const next = $derived(kind === "weekly" && !days.length ? null : nextRun(repeat, new Date()));
  const ready = $derived(!!name.trim() && !!prompt.trim() && !!next && !busy);

  function sheet(dialog: HTMLDialogElement) {
    if (open && !dialog.open) {
      const r = schedule?.repeat;
      name = schedule?.name ?? "";
      prompt = schedule?.prompt ?? "";
      kind = r?.type ?? "daily";
      time = r && "time" in r ? r.time : "09:00";
      hours = r?.type === "hourly" ? r.intervalHours : 4;
      days = r?.type === "weekly" ? r.days : ["MO"];
      error = null;
      dialog.showModal();
      dialog.focus();
    }
    if (!open && dialog.open) dialog.close();
  }

  const toggle = (day: Weekday) => (days = days.includes(day) ? days.filter((d) => d !== day) : WEEKDAYS.filter((d) => d === day || days.includes(d)));

  async function act(work: () => Promise<unknown>, failed: string) {
    busy = true;
    error = null;
    try {
      await work();
      onClose();
    } catch (err) {
      error = err instanceof Error ? err.message : failed;
    } finally {
      busy = false;
    }
  }

  const save = (paused = schedule?.paused) =>
    act(() => schedules.save(path, { id: schedule?.id, name: name.trim(), prompt: prompt.trim(), repeat, ...(paused ? { paused } : {}) }), "Couldn't save the schedule.");

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (ready) void save();
  }
</script>

<dialog tabindex="-1" {@attach sheet} onclose={onClose} onclick={(e) => e.target === e.currentTarget && onClose()} aria-labelledby="schedule-title">
  <form onsubmit={submit}>
    <div class="top">
      <h1 id="schedule-title">{schedule ? "Schedule" : "New schedule"}</h1>
      {#if schedule}
        <button class="run" type="button" disabled={busy} onclick={() => act(() => schedules.run(path, schedule.id), "Couldn't start a run.")}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 4 20 12 6 20" /></svg>Run now
        </button>
      {:else}
        <button class="cancel" type="button" onclick={onClose}>Cancel</button>
      {/if}
    </div>

    <label>
      <span>Name</span>
      <input bind:value={name} required autocomplete="off" placeholder="Sync prayer times" />
    </label>

    <label>
      <span>What to do</span>
      <textarea bind:value={prompt} rows="3" required placeholder="Follow RUNBOOK.md for the next 7 days."></textarea>
    </label>

    <fieldset>
      <legend>Repeat</legend>
      <div class="kinds">
        {#each KINDS as option (option.type)}
          <button type="button" class={{ on: kind === option.type }} aria-pressed={kind === option.type} onclick={() => (kind = option.type)}>{option.name}</button>
        {/each}
      </div>
      {#if kind === "weekly"}
        <div class="days">
          {#each WEEKDAYS as day (day)}
            <button type="button" class={{ on: days.includes(day) }} aria-pressed={days.includes(day)} aria-label={DAY_NAMES[day]} onclick={() => toggle(day)}>{DAY_LETTERS[day]}</button>
          {/each}
        </div>
      {/if}
      {#if kind === "hourly"}
        <label class="row">
          <span>Every</span>
          <select bind:value={hours}>
            {#each [1, 2, 3, 4, 6, 8, 12] as n (n)}<option value={n}>{n === 1 ? "hour" : `${n} hours`}</option>{/each}
          </select>
        </label>
      {:else}
        <label class="row">
          <span>At</span>
          <input type="time" bind:value={time} required />
        </label>
      {/if}
      <small>{next ? `Next run ${whenLabel(next.getTime())}` : "Pick at least one day"}</small>
    </fieldset>

    {#if error}<p class="error" role="alert">{error}</p>{/if}

    <div class="actions">
      {#if schedule}
        <button class="delete" type="button" disabled={busy} onclick={() => act(() => schedules.remove(path, schedule.id), "Couldn't delete the schedule.")}>Delete</button>
        <button class="pause" type="button" disabled={!ready} onclick={() => save(!schedule.paused)}>{schedule.paused ? "Resume" : "Pause"}</button>
      {/if}
      <button class="save" type="submit" disabled={!ready}>Save</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(100%, var(--app-max-width));
    max-width: 100%;
    max-height: 92vh;
    margin: auto auto 0;
    padding: 0;
    border: 0;
    border-radius: var(--radius-xl) var(--radius-xl) 0 0;
    background: var(--surface);
    color: var(--text);
  }

  dialog:focus {
    outline: none;
  }

  dialog::backdrop {
    background: rgba(0, 0, 0, 0.5);
  }

  form {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: var(--space-lg) var(--space-md) calc(var(--space-md) + env(safe-area-inset-bottom));
  }

  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  h1 {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: 600;
  }

  button {
    font: inherit;
    cursor: pointer;
  }

  button:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .cancel {
    height: 36px;
    padding: 0 12px;
    border: 0;
    background: none;
    color: var(--muted);
    font-size: var(--text-md);
  }

  .run {
    height: 34px;
    padding: 0 14px;
    display: flex;
    align-items: center;
    gap: 6px;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--surface-2);
    color: var(--text);
    font-size: var(--text-sm);
    font-weight: 500;
  }

  .run svg {
    width: 12px;
    height: 12px;
    fill: currentColor;
  }

  label,
  fieldset {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
    gap: 8px;
  }

  legend,
  label > span {
    padding: 0;
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 500;
  }

  legend {
    padding-bottom: 8px;
  }

  input,
  textarea,
  select {
    box-sizing: border-box;
    border: 0;
    border-radius: var(--radius-md);
    background: var(--bg);
    color: var(--text);
    font: inherit;
    font-size: 16px;
    outline: none;
  }

  input {
    height: 44px;
    padding: 0 14px;
  }

  textarea {
    padding: 12px 14px;
    line-height: 22px;
    resize: none;
  }

  .kinds {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
    padding: 4px;
    border-radius: var(--radius-lg);
    background: var(--bg);
  }

  .kinds button {
    height: 36px;
    border: 0;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--muted);
    font-size: var(--text-md);
    font-weight: 500;
  }

  .kinds .on {
    background: var(--surface-2);
    color: var(--text);
  }

  .days {
    display: flex;
    gap: 4px;
  }

  .days button {
    flex: 1;
    height: 38px;
    border: 0;
    border-radius: var(--radius-full);
    background: var(--bg);
    color: var(--muted);
    font-size: var(--text-sm);
    font-weight: 500;
  }

  .days .on {
    background: var(--text);
    color: var(--bg);
  }

  .row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    height: 44px;
    padding: 0 6px 0 14px;
    border-radius: var(--radius-md);
    background: var(--bg);
  }

  .row > span {
    color: var(--text);
    font-size: var(--text-base);
    font-weight: 400;
  }

  .row input,
  .row select {
    height: 40px;
    padding: 0 8px;
    background: transparent;
    font-family: var(--font-mono, inherit);
    text-align: right;
  }

  small {
    padding: 0 4px;
    color: var(--muted);
    font-size: var(--text-sm);
    line-height: 18px;
  }

  .error {
    margin: 0;
    color: var(--red);
    font-size: var(--text-md);
  }

  .actions {
    display: flex;
    gap: var(--space-sm);
  }

  .actions button {
    height: 48px;
    padding: 0 16px;
    border: 0;
    border-radius: var(--radius-full);
    font-size: var(--text-base);
    font-weight: 500;
  }

  .delete {
    background: none;
    color: var(--red);
  }

  .pause {
    background: var(--surface-2);
    color: var(--text);
  }

  .save {
    flex: 1;
    background: var(--green);
    color: var(--on-green);
    font-weight: 600;
  }
</style>
