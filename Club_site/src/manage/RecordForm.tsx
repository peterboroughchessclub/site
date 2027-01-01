import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { messageOf } from '../app/service';

export type Value = string | boolean;
export type Values = Record<string, Value>;

interface Basic {
  name: string;
  label: string;
  hint?: string;
  required?: boolean;
}

export type Field = Basic & (
  | { type?: 'text' | 'email' | 'tel' | 'url' | 'date' | 'number' | 'password'; most?: number; autoComplete?: string }
  | { type: 'area'; rows?: number }
  | { type: 'check' }
  | { type: 'choice'; options: [value: string, text: string][] }
);

interface RecordFormProps {
  fields: Field[];
  initial: Values;
  save: (values: Values) => Promise<void>;
  saveLabel?: string;
  /** Shown below the fields, and follows what is typed. */
  preview?: (values: Values) => ReactNode;
  /** Deletes the thing this form is about, after the question. */
  remove?: { question: string; run: () => Promise<void> };
}

/** The one form behind every screen that adds or changes something. */
export function RecordForm({ fields, initial, save, saveLabel = 'Save', preview, remove }: RecordFormProps) {
  const [values, setValues] = useState(initial);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isChanged = fields.some(({ name }) => values[name] !== initial[name]);
  useUnsaved(isChanged && !isBusy);

  const run = async (work: () => Promise<void>) => {
    setIsBusy(true);
    setError(null);
    try {
      await work();
    } catch (problem) {
      setError(messageOf(problem));
    }
    setIsBusy(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(() => save(values));
  };
  // The service begins its message with the name of the field that is wrong.
  const wrong = fields.find(({ name }) => error?.startsWith(`${name}: `));
  return (
    <form className="card stack" onSubmit={submit}>
      {fields.map((field) => (
        <FieldInput
          key={field.name} field={field} value={values[field.name] ?? ''}
          error={field === wrong ? error?.slice(field.name.length + 2) : undefined}
          onChange={(value) => { setValues((now) => ({ ...now, [field.name]: value })); }}
        />
      ))}
      {preview?.(values)}
      {error && <p className="notice error" role="alert">{wrong ? `${wrong.label}: ${error.slice(wrong.name.length + 2)}` : error}</p>}
      <div className="actions">
        <button type="submit" className="button primary" disabled={isBusy}>{isBusy ? 'Wait…' : saveLabel}</button>
        {remove && (
          <button type="button" className="button danger" disabled={isBusy} onClick={() => { if (confirm(remove.question)) void run(remove.run); }}>Delete</button>
        )}
      </div>
    </form>
  );
}

function FieldInput({ field, value, error, onChange }: { field: Field; value: Value; error: string | undefined; onChange: (value: Value) => void }) {
  const { name, label, hint, required = false } = field;
  const common = { name, required, 'aria-invalid': error ? true : undefined, 'aria-describedby': hint ? `${name}-hint` : undefined };
  if (field.type === 'check') {
    return (
      <div>
        <label className="choice"><input {...common} type="checkbox" checked={value === true} onChange={(event) => { onChange(event.target.checked); }} />{label}</label>
        {hint && <p className="muted small" id={`${name}-hint`}>{hint}</p>}
      </div>
    );
  }
  const text = String(value);
  return (
    <div className="stack tight">
      <label className="field">
        {label}
        {field.type === 'area' && <textarea {...common} rows={field.rows ?? 3} value={text} onChange={(event) => { onChange(event.target.value); }} />}
        {field.type === 'choice' && (
          <select {...common} value={text} onChange={(event) => { onChange(event.target.value); }}>
            {field.options.map(([option, shown]) => <option key={option} value={option}>{shown}</option>)}
          </select>
        )}
        {field.type !== 'area' && field.type !== 'choice' && (
          <input
            {...common} type={field.type ?? 'text'} maxLength={field.most} autoComplete={field.autoComplete ?? 'off'}
            value={text} onChange={(event) => { onChange(event.target.value); }}
          />
        )}
      </label>
      {hint && <p className="muted small" id={`${name}-hint`}>{hint}</p>}
    </div>
  );
}

/** Asks before something typed is lost, whether the page closes or a link leads away. */
export function useUnsaved(isChanged: boolean) {
  useEffect(() => {
    if (!isChanged) return;
    const closing = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    const clicking = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!link || link.getAttribute('target') === '_blank' || confirm('Leave without saving?')) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('beforeunload', closing);
    // Before the router sees the click.
    window.addEventListener('click', clicking, true);
    return () => {
      window.removeEventListener('beforeunload', closing);
      window.removeEventListener('click', clicking, true);
    };
  }, [isChanged]);
}

/** What a form holds of something stored: everything as text, except what is ticked. */
export function valuesOf(fields: Field[], record: object = {}): Values {
  const stored = record as Record<string, unknown>;
  return Object.fromEntries(fields.map(({ name, type }) => {
    const value = stored[name];
    if (type === 'check') return [name, Boolean(value)];
    return [name, value === null || value === undefined ? '' : String(value as string | number)];
  }));
}

/** A number, or null if nothing is filled in. */
export const numberOf = (value: Value | undefined) => (value === '' || value === undefined ? null : Number(value));
