import { useState, type InputHTMLAttributes } from 'react';

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur' | 'onKeyDown'>;

/** Text input that keeps what is typed as a local draft and commits it on blur or Enter. */
export function DraftInput({
  value,
  onCommit,
  ...props
}: InputProps & {
  /** Stored value, shown whenever the user is not editing. */
  value: string;
  /** Called with the typed text when it differs from `value`. */
  onCommit: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (text: string) => {
    setDraft(null);
    if (text !== value) onCommit(text);
  };
  return (
    <input
      {...props}
      value={draft ?? value}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={(e) => commit(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit(e.currentTarget.value);
      }}
    />
  );
}

/** Character level input: rounds and clamps to 1–100 on commit; blank input keeps the old level. */
export function LevelInput({
  value,
  onCommit,
  ...props
}: InputProps & {
  /** Stored level. */
  value: number;
  /** Called with the new level when it changed. */
  onCommit: (level: number) => void;
}) {
  return (
    <DraftInput
      {...props}
      type="number"
      min={1}
      max={100}
      value={String(value)}
      onCommit={(text) => {
        const level = Math.max(1, Math.min(100, Math.round(Number(text))));
        if (text.trim() && level !== value) onCommit(level);
      }}
    />
  );
}
