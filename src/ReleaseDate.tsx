const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// Release dates are calendar values. Do not shift midnight into another day.
function formatDate(value: string) {
  const iso = /^(\d{4})-(\d{2})(?:-(\d{2}))?(?:T.*)?$/.exec(value);
  if (!iso) return value;
  const [, year, month, day] = iso;
  const name = months[Number(month) - 1];
  if (!name) return year;
  return day && Number(day) > 0
    ? Number(day) + " " + name + " " + year
    : name + " " + year;
}
export function ReleaseDate({ date }: { date?: string }) {
  const value = date?.trim();
  if (!value || !/[0-9]{4}/.test(value)) return null;
  const text = formatDate(value);
  return (
    <span className="release-date" title={"Released " + text}>
      {text}
    </span>
  );
}
