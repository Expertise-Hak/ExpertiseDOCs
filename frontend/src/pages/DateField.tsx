import { useId, useRef } from 'react';
import { dateError, dateFromInput } from '../api/validation';
import type { useFieldError } from './useFieldError';

interface Props {
  label: string;
  field: ReturnType<typeof useFieldError>;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  min?: string;
  max?: string;
}

const calendarDate = (value?: string) => value && !dateError(value) ? value : undefined;

// Native date inputs expose the same empty string for an unfinished and an impossible date.
// Keep manual entry visible, and use the native control only to select a calendar date.
export function DateField({label,field,value,onChange,required,min,max}: Props) {
  const id = useId();
  const manual = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const display = value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3.$2.$1');
  return <div className="form-row">
    <label htmlFor={id}>{label}{required && ' *'}</label>
    <div className="date-control">
      <input id={id} ref={manual} type="text" data-date="" inputMode="numeric" placeholder="ДД.ММ.ГГГГ"
        autoComplete="off" required={required} value={display} {...field.props}
        onChange={event => onChange(dateFromInput(event.target.value))} />
      <input type="date" ref={picker} tabIndex={-1} aria-hidden="true"
        value={calendarDate(value) ?? ''} min={calendarDate(min)} max={calendarDate(max)}
        onChange={event => { onChange(event.target.value); field.props.onBlur(); }} />
      <button type="button" className="date-trigger" aria-label={'Открыть календарь · ' + label}
        title="Открыть календарь" onClick={() => {
          // Older browsers and embedded views may restrict the system picker.
          const input = picker.current;
          try {
            if (input?.showPicker) input.showPicker();
            else manual.current?.focus();
          } catch {
            manual.current?.focus();
          }
        }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 2v6m10-6v6M3 11h18"/>
        </svg>
      </button>
    </div>
    {field.hint}
  </div>;
}
