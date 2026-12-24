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

export function dateError(value: string, required = true) {
  if (!value) return required ? 'Укажите дату' : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000') ||
    !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
    return 'Укажите существующую дату с четырёхзначным годом';
  return '';
}
