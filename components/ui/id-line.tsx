import { CopyButton } from "@/components/settings/copy-button";

/** A number people quote to support, small, with a copy button. Shows nothing while there is none. */
export function IdLine({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <p className="flex items-center gap-2 text-caption text-ink-3">
      {label} <span className="figures text-ink-2">{value}</span>
      <CopyButton value={value} label={`Copy ${label}`} />
    </p>
  );
}
