import React from "react";
export function Panel({title, actions, children, className=""}: {
  title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string;
}) {
  return <section className={`cs-panel ${className}`}>
    {(title || actions) && <header className="cs-panel__header">
      <div className="cs-panel__title">{title}</div><div>{actions}</div>
    </header>}
    {children}
  </section>;
}
