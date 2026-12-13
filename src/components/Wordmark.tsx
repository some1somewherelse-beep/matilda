/** "Matilda", set the way the reader sets a word: pivot letter marked. */
export function Wordmark() {
  return (
    <div className="wordmark" role="img" aria-label="Matilda">
      <span aria-hidden="true">Ma</span>
      <span className="wordmark__pivot" aria-hidden="true">t</span>
      <span aria-hidden="true">ilda</span>
    </div>
  );
}
