import { useId, useState } from 'react';

export function useFieldError(problem: string) {
  const id = useId();
  const [touched, touch] = useState(false);
  const message = touched && problem;
  return {
    props: {
      onBlur: () => touch(true),
      'aria-invalid': !!message,
      'aria-describedby': message ? id : undefined,
    },
    hint: message && <small className="field-error" id={id} role="alert">{message}</small>,
    check(skip = false) {
      if (skip) return true;
      touch(true);
      return !problem;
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
