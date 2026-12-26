import { useState, type ReactNode } from 'react';

export function Table<T>({title, columns, rows, cells}: {
  title:string; columns:string[]; rows:T[]; cells:(row:T) => ReactNode[];
}) {
  const size = 15;
  const [offset,set] = useState(0);
  if (!rows.length) return <p className="empty-state" role="status">Нет записей. Проверьте условия отбора.</p>;
  const page = offset >= rows.length ? 0 : offset;
  return <>
    <table aria-label={title}><thead><tr>{columns.map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
      <tbody>{rows.slice(page,page+size).map((row,i) => <tr key={page+i}>
        {cells(row).map((value,k) => <td data-label={columns[k]} key={columns[k]}>{value}</td>)}
      </tr>)}</tbody>
    </table>
    {rows.length > size && <div className="request-actions">
      <button className="back-button" disabled={!page} onClick={() => set(page-size)}>Назад</button>
      <span>{page+1}–{Math.min(page+size,rows.length)} из {rows.length}</span>
      <button className="back-button" disabled={page+size>=rows.length} onClick={() => set(page+size)}>Далее</button>
    </div>}
  </>;
}
