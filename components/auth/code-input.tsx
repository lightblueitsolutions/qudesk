"use client";

import { useRef, useState } from "react";

/** Six boxes for a one-time code: auto-advance, backspace goes back, paste fills all. */
export function CodeInput({ name, autoFocus }: { name: string; autoFocus?: boolean }) {
  const [digits, setDigits] = useState<string[]>(Array(6).fill(""));
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  const put = (start: number, text: string) => {
    const clean = text.replace(/\D/g, "").slice(0, 6 - start).split("");
    if (!clean.length) return;
    const next = [...digits];
    clean.forEach((d, i) => (next[start + i] = d));
    setDigits(next);
    refs.current[Math.min(start + clean.length, 5)]?.focus();
  };

  return (
    <div className="flex justify-between gap-2" role="group" aria-label="6-digit code">
      <input type="hidden" name={name} value={digits.join("")} />
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          className="qd-input h-14 w-12 text-center font-mono text-fig-m"
          inputMode="numeric"
          autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={`Digit ${i + 1}`}
          maxLength={1}
          value={d}
          autoFocus={autoFocus && i === 0}
          onChange={(e) => {
            if (!e.target.value) { const n = [...digits]; n[i] = ""; setDigits(n); return; }
            put(i, e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !digits[i] && i > 0) refs.current[i - 1]?.focus();
          }}
          onPaste={(e) => { e.preventDefault(); put(0, e.clipboardData.getData("text")); }}
        />
      ))}
    </div>
  );
}
