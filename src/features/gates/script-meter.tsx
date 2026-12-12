"use client";

/*
  ScriptMeter (Gate G UX half, D-15): the composer's live count in the
  text's own unit. Unit and count come from plan 04's countForText /
  unitForText; limits come from LIMITS, never literals here. The word
  and char spools are independent pools (E7): a char stitch reads
  spoolByUnit.char (never wordsUsedToday), a word stitch reads
  spoolByUnit.word. Signed out, nothing is spent yet, so the meter
  shows the full pool — no one is counting (D-17).
*/
import { useStitched } from "@/data/provider";
import { LIMITS, countForText, type CountUnit } from "@/domain/rules";
import { cx } from "@/ui";

function unitLabel(unit: CountUnit, n: number): string {
  if (unit === "word") {
    return n === 1 ? "1 word" : `${n} words`;
  }
  return n === 1 ? "1 character" : `${n} characters`;
}

export function ScriptMeter({ text, hideSpool = false }: { text: string; hideSpool?: boolean }) {
  const me = useStitched((state) => state.me);
  const counted = countForText(text);
  const unit = counted.unit;
  const usedToday = me?.spoolByUnit[unit] ?? 0;
  const poolLeft = Math.max(0, LIMITS[unit].spool - usedToday);
  const remaining = poolLeft - counted.units;
  const overStitchLimit = counted.units > LIMITS[unit].stitch;
  const unitWord = unit === "word" ? "words" : "characters";

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-meta text-ink-soft">
      <span className={cx(overStitchLimit ? "text-danger" : undefined)}>
        {counted.units} / {LIMITS[unit].stitch} {unitWord}
      </span>
      {hideSpool ? null : (
        <span>
          {remaining >= 0
            ? `${unitLabel(unit, remaining)} left today`
            : `over by ${unitLabel(unit, -remaining)}`}
        </span>
      )}
    </div>
  );
}
