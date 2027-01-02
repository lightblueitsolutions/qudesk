/* eslint-disable @next/next/no-img-element -- the one place that shows an uploaded picture; it is small and already resized */
/**
 * A picture whose place is kept before it is there (v8.1 §25.2, D-0461): a grey block of the right size, and the picture
 * fades in over it. No blurred small copy first: QuDesk shows a few logos and faces only (written exception, D-0251).
 */
export function ReservedImage({ src, alt, width, height, fit = "contain", eager = false, align = "center", className = "" }: {
  src: string; alt: string; width: number; height: number; fit?: "contain" | "cover";
  /** For a picture at the top of the page, which must not wait. */
  eager?: boolean; /** Where a narrower picture stands in its place. */ align?: "center" | "left"; className?: string;
}) {
  return (
    <span className={`relative inline-block shrink-0 overflow-hidden ${className}`} style={{ width, maxWidth: "100%", aspectRatio: `${width}/${height}` }}>
      <img src={src} alt={alt} width={width} height={height} loading={eager ? "eager" : "lazy"} decoding="async"
        className={`qd-fade-in size-full ${fit === "cover" ? "object-cover" : "object-contain"}${align === "left" ? " object-left" : ""}`} />
    </span>
  );
}
