/** メニューの下に示す文 */
export const Lines = ({ lines }: { readonly lines: readonly string[] }) => (
  <section>
    {lines.map((line, i) => (
      <p key={i}>{line}</p>
    ))}
  </section>
)
