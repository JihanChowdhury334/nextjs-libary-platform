/** Below this many free seats the count is worth a warning colour. */
const FEW = 10;

export default function SeatCount({ seatsFree }: { seatsFree: number }) {
  const [text, color] =
    seatsFree === 0
      ? ["Sold out", "var(--color-danger)"]
      : [
          `${seatsFree.toLocaleString("en-CA")} ${seatsFree === 1 ? "seat" : "seats"} left`,
          seatsFree < FEW ? "var(--color-warn)" : "var(--color-ok)",
        ];
  return (
    <p className="font-bold tabular-nums" style={{ color }}>
      {text}
    </p>
  );
}
