export function emailError(value: string, employee = false) {
  const email = value.trim();
  if (!email) return 'Укажите электронную почту';
  const [local, domain, extra] = email.split('@');
  if (extra !== undefined || !domain?.includes('.') || email.length > 254 || local.length > 64 ||
    !/^[a-z0-9!#$%&'*+/=?^_{|}~\x60-]+(?:\.[a-z0-9!#$%&'*+/=?^_{|}~\x60-]+)*$/i.test(local) ||
    !domain.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)))
    return 'Введите адрес в формате name@example.ru';
  return employee && domain.toLowerCase() !== 'sirius.ru' ? 'Для работника укажите контакт @sirius.ru' : '';
}

// Keep partial input intact until it can be validated. Only ISO dates pass dateError.
export function dateFromInput(text: string) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(text);
  return match ? match[3] + '-' + match[2] + '-' + match[1] : text;
}

export function dateError(value: string, required = true) {
  if (!value) return required ? 'Укажите дату' : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
    return /^(\d{0,2}\.){0,2}\d{0,4}$/.test(value) || /^\d{1,7}$/.test(value)
      ? 'Укажите дату полностью' : 'Введите дату в формате ДД.ММ.ГГГГ';
  if (value.startsWith('0000') || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value) return 'Такой даты не существует';
  return '';
}
