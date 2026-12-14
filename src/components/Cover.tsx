import { useEffect, useRef, useState } from 'react';
import { getCover, removeCover, saveCover } from '../lib/storage';
import { coverChanged, makeThumb } from '../lib/cover';

/** A book's cover thumbnail (a data URL), kept up to date when it changes. `again` reloads it when it changes. */
export function useCover(bookId: string | undefined, again?: unknown): string | undefined {
  const [cover, setCover] = useState<{ id: string; data?: string }>();
  useEffect(() => {
    if (!bookId) return;
    let live = true;
    const load = () => void getCover(bookId).then((c) => live && setCover({ id: bookId, data: c?.data }));
    load();
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail === bookId) load();
    };
    window.addEventListener('matilda:cover', on);
    return () => {
      live = false;
      window.removeEventListener('matilda:cover', on);
    };
  }, [bookId, again]);
  return cover && cover.id === bookId ? cover.data : undefined;
}

/** "Add a cover" or "Change cover", and "Remove cover", for the open book. Any picture will do. */
export function CoverLinks({ bookId, has }: { bookId: string; has: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setStatus('');
          const data = await makeThumb(file);
          if (!data) {
            setStatus('Matilda couldn’t read that picture. Try a JPEG or PNG.');
            return;
          }
          await saveCover(bookId, data, true);
          coverChanged(bookId);
        }}
      />
      <button className="link" onClick={() => input.current?.click()}>
        {has ? 'Change cover' : 'Add a cover'}
      </button>
      {has && (
        <button
          className="link"
          onClick={async () => {
            await removeCover(bookId);
            coverChanged(bookId);
          }}
        >
          Remove cover
        </button>
      )}
      {status && (
        <span className="cover-status" role="alert">
          {status}
        </span>
      )}
    </>
  );
}
