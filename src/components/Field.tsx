type Props = {
  name: string;
  label: string;
  error?: string;
  hint?: string;
  className?: string;
} & (
  | ({ as?: "input" } & React.InputHTMLAttributes<HTMLInputElement>)
  | ({ as: "textarea" } & React.TextareaHTMLAttributes<HTMLTextAreaElement>)
  | ({ as: "select" } & React.SelectHTMLAttributes<HTMLSelectElement>)
);

/** A labelled control with its hint, or its error once there is one. */
export default function Field({
  name,
  label,
  error,
  hint,
  className = "",
  as: Control = "input",
  ...control
}: Props) {
  const note = error ?? hint;
  // The three controls share every prop used here, which TypeScript cannot see
  // through a union of element names.
  const Element = Control as "input";
  return (
    <div className={`field ${className}`}>
      <label htmlFor={name} className="field-label">
        {label}
      </label>
      <Element
        id={name}
        name={name}
        className="input"
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? `${name}-note` : undefined}
        {...(control as React.InputHTMLAttributes<HTMLInputElement>)}
      />
      {note && (
        <p id={`${name}-note`} className={error ? "field-error" : "field-hint"}>
          {note}
        </p>
      )}
    </div>
  );
}
