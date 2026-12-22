export function PublicPage({
  title,
  lede,
  sections,
}: {
  title: string;
  lede: string;
  sections: Array<{ heading: string; paragraphs: string[] }>;
}) {
  return (
    <main className="public">
      <h1>{title}</h1>
      <p className="lede">{lede}</p>
      {sections.map((section) => (
        <section key={section.heading}>
          <h2>{section.heading}</h2>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </section>
      ))}
    </main>
  );
}
