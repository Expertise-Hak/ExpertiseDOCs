import { useId, useRef, useState, type FormEvent } from 'react';

export function useFieldError(problem: string) {
  const id = useId();
  const [touched, touch] = useState(false);
  // A partially typed native date has an empty value, even in an optional field.
  const date = useRef<HTMLInputElement>(null);
  const [incomplete, setIncomplete] = useState(false);
  const issue = incomplete && date.current ? 'Укажите дату полностью и проверьте день, месяц и год' : problem;
  const message = touched && issue;
  return {
    props: {
      onBlur: () => {
        if (date.current) setIncomplete(date.current.validity.badInput);
        touch(true);
      },
      'aria-invalid': !!message,
      'aria-describedby': message ? id : undefined,
    },
    dateInput: {
      ref: date,
      onInput: (e: FormEvent<HTMLInputElement>) => setIncomplete(e.currentTarget.validity.badInput),
    },
    hint: message && <small className="field-error" id={id} role="alert">{message}</small>,
    check(skip = false) {
      const badInput = !!date.current?.validity.badInput;
      setIncomplete(badInput);
      if (skip && !badInput) return true;
      touch(true);
      return !badInput && !problem;
    },
  };
}

// Repeated rows (coauthors, directories) cannot call hooks inside their map.
export function useFieldGroup(issues: Record<string, string>) {
  const prefix = useId();
  const [seen, setSeen] = useState<Record<string, boolean>>({});
  const [submitted, submit] = useState(false);
  const visible = (name: string) => (submitted || seen[name]) && issues[name];
  return {
    props(name: string) {
      return {
        onBlur: () => setSeen(prev => prev[name] ? prev : { ...prev, [name]: true }),
        'aria-invalid': !!visible(name),
        'aria-describedby': visible(name) ? prefix + name : undefined,
      };
    },
    hint(name: string) {
      return visible(name) && <small className="field-error" id={prefix + name} role="alert">{issues[name]}</small>;
    },
    check() {
      submit(true);
      return !Object.values(issues).some(Boolean);
    },
  };
}
